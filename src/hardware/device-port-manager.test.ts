import { describe, expect, it, vi } from "vite-plus/test";
import {
  FakeSerialBackend,
  FakeUsbBackend,
  SerialHost,
  type KernelHandle,
  type Subprocess,
  type Usb,
  type UsbBackend,
  type UsbPortState,
  type WebSerialPort,
  type WebUsbDevice,
} from "unkernel/web";
import {
  BUILTIN_USB_SERIAL_DRIVERS,
  DevicePortManager,
  identifyUsbBridge,
} from "./device-port-manager.ts";

function createMockKernelForSerial(options?: {
  diagnostic?: string;
  usbAttach?: (backend: UsbBackend) => Promise<number>;
  usbDetach?: (slot: number) => Promise<void>;
  onExec?: (
    file: string,
    args: string[],
    opts?: { input?: string },
  ) => {
    stdout: string;
    stderr: string;
    exitCode: number;
    signal: null;
  };
}) {
  const serialHost = new SerialHost({
    ports: 4,
    send: () => {},
  });

  const events: string[] = [];
  const spawnCommands: Array<{ file: string; args: string[] }> = [];
  let activeMonitorEndResolve: ((res: { type: "exit"; code: number }) => void) | null = null;
  let activeStdoutController: ReadableStreamDefaultController<Uint8Array> | null = null;
  const usbListeners = new Set<(state: UsbPortState) => void>();
  const usbAttach = options?.usbAttach ?? vi.fn(async () => 0);
  const usbDetach = options?.usbDetach ?? vi.fn(async () => {});

  const usbMock: Partial<Usb> = {
    ports: 4,
    probed: true,
    attach: usbAttach,
    detach: usbDetach,
    onChange: (listener) => {
      usbListeners.add(listener);
      return () => usbListeners.delete(listener);
    },
  };

  const vm = {
    serial: serialHost,
    usb: usbMock as Usb,
    spawn: vi.fn(async (file: string, args: string[]) => {
      events.push("monitor:spawn");
      spawnCommands.push({ file, args });
      const stdout = new ReadableStream<Uint8Array>({
        start(ctrl) {
          activeStdoutController = ctrl;
          ctrl.enqueue(new TextEncoder().encode("boot tick\n"));
        },
      });
      const stderr = new ReadableStream<Uint8Array>({
        start(ctrl) {
          if (options?.diagnostic) ctrl.enqueue(new TextEncoder().encode(options.diagnostic));
          ctrl.close();
        },
      });
      const ended = new Promise<{ type: "exit"; code: number }>((resolve) => {
        activeMonitorEndResolve = resolve;
      });
      const proc: Partial<Subprocess> = {
        stdout,
        stderr,
        ended,
        kill: vi.fn(async () => {
          events.push("monitor:kill");
          try {
            activeStdoutController?.close();
          } catch {
            // already closed
          }
          activeMonitorEndResolve?.({ type: "exit", code: 0 });
        }),
      };
      return proc as Subprocess;
    }),
    exec: vi.fn(async (file: string, args: string[], execOpts?: { input?: string }) => {
      if (options?.onExec) {
        return options.onExec(file, args, execOpts);
      }
      return { stdout: "", stderr: "", exitCode: 0, signal: null };
    }),
  };

  return {
    vm: vm as unknown as KernelHandle,
    serialHost,
    events,
    spawnCommands,
    usbAttach,
    usbDetach,
    emitUsbChange: (state: UsbPortState) => {
      for (const listener of usbListeners) listener(state);
    },
  };
}

function makeFakeWebUsbDevice(
  vendorId = 0x1a86,
  productId = 0x7523,
  productName = "USB Serial",
): WebUsbDevice {
  const target = new EventTarget();
  return Object.assign(target, {
    vendorId,
    productId,
    productName,
    opened: false,
    configuration: null,
    open: async () => {},
    close: async () => {},
    reset: async () => {},
    selectConfiguration: async () => {},
    claimInterface: async () => {},
    releaseInterface: async () => {},
    selectAlternateInterface: async () => {},
    clearHalt: async () => {},
    controlTransferIn: async () => ({ status: "ok", data: null }),
    controlTransferOut: async () => ({ status: "ok", bytesWritten: 0 }),
    transferIn: async () => ({ status: "ok", data: null }),
    transferOut: async () => ({ status: "ok", bytesWritten: 0 }),
    isochronousTransferIn: async () => ({ packets: [] }),
    isochronousTransferOut: async () => ({ packets: [] }),
  });
}

function makeFakeWebSerialPort(): WebSerialPort {
  const target = new EventTarget();
  return Object.assign(target, {
    readable: null,
    writable: null,
    connected: true,
    open: async () => {},
    close: async () => {},
    getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
    setSignals: async () => {},
    getSignals: async () => ({
      clearToSend: true,
      dataCarrierDetect: false,
      dataSetReady: true,
      ringIndicator: false,
    }),
  });
}

describe("DevicePortManager", () => {
  it("keeps monitor errors out of board output", async () => {
    const { vm } = createMockKernelForSerial({ diagnostic: "cat: disconnected" });
    const report = vi.fn();
    const manager = new DevicePortManager({ onMonitorError: report });
    manager.bindKernel(vm);
    manager.attachCustomBackend(new FakeSerialBackend({ info: { label: "board" } }), {
      usbVendorId: 0x303a,
      usbProductId: 0x1001,
    });
    await manager.startMonitor();
    await vi.waitFor(() => expect(report).toHaveBeenCalledWith("cat: disconnected"));
    expect(manager.getRecentLines()).toEqual(["boot tick"]);
    await manager.stopMonitor();
  });

  it("suspends an active serial monitor before upload and resumes afterwards even on error", async () => {
    const { vm, events } = createMockKernelForSerial();
    const fakeBackend = new FakeSerialBackend({
      info: { label: "USB 303a:1001", usbVendorId: 0x303a, usbProductId: 0x1001 },
    });

    const manager = new DevicePortManager();
    manager.bindKernel(vm);
    manager.attachCustomBackend(fakeBackend, { usbVendorId: 0x303a, usbProductId: 0x1001 });

    await manager.startMonitor(115200);
    expect(manager.isMonitorActive).toBe(true);

    // Wait a microtask so initial stdout chunk populates recentLines
    await new Promise((r) => setTimeout(r, 10));
    expect(manager.getRecentLines()).toContain("boot tick");

    await manager.withExclusivePort(async (portPath) => {
      expect(portPath).toBe("/dev/ttyACM0");
      expect(manager.isMonitorActive).toBe(false);
      events.push("upload:run");
    });

    expect(events).toEqual(["monitor:spawn", "monitor:kill", "upload:run", "monitor:spawn"]);
    expect(manager.isMonitorActive).toBe(true);

    // Ensure monitor still resumes if upload rejects
    await expect(
      manager.withExclusivePort(async () => {
        events.push("upload:fail");
        throw new Error("flash failed");
      }),
    ).rejects.toThrow("flash failed");

    expect(events).toEqual([
      "monitor:spawn",
      "monitor:kill",
      "upload:run",
      "monitor:spawn",
      "monitor:kill",
      "upload:fail",
      "monitor:spawn",
    ]);
    expect(manager.isMonitorActive).toBe(true);
  });

  it("triggers wanted port prompt when guest opens an unattached serial slot", async () => {
    const { vm, serialHost } = createMockKernelForSerial();
    const port = makeFakeWebSerialPort();
    const requestPort = vi.fn(async () => port);

    const manager = new DevicePortManager({
      serialProvider: () => ({
        ...new EventTarget(),
        requestPort,
        getPorts: async () => [port],
      }),
      backendFactory: () => new FakeSerialBackend(),
    });
    manager.bindKernel(vm);

    serialHost.receive({ op: "wanted", port: 0 });
    await new Promise((r) => setTimeout(r, 15));

    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(manager.board?.label).toBe("USB 303a:1001");
    expect(manager.board?.portPath).toBe("/dev/ttyACM0");
    expect(manager.board?.transport).toBe("webserial");
  });

  it("identifies common USB-UART bridge chips and built-in kernel drivers", () => {
    expect(BUILTIN_USB_SERIAL_DRIVERS.map((d) => d.kernelDriver)).toEqual([
      "ch341",
      "cp210x",
      "ftdi_sio",
      "pl2303",
    ]);
    expect(identifyUsbBridge({ usbVendorId: 0x1a86, usbProductId: 0x7523 })).toEqual({
      chipName: "WCH CH340",
      kernelDriver: "ch341",
    });
    expect(identifyUsbBridge({ usbVendorId: 0x1a86, usbProductId: 0x55d4 })).toEqual({
      chipName: "WCH CH9102",
      kernelDriver: "cdc_acm",
    });
    expect(identifyUsbBridge({ usbVendorId: 0x1a86, usbProductId: 0x55d3 })).toEqual({
      chipName: "WCH CH343",
      kernelDriver: "cdc_acm",
    });
    expect(identifyUsbBridge({ usbVendorId: 0x1a86, usbProductId: 0x5523 })).toEqual({
      chipName: "WCH CH341",
      kernelDriver: "ch341",
    });
    expect(identifyUsbBridge({ usbVendorId: 0x10c4, usbProductId: 0xea60 })).toEqual({
      chipName: "Silicon Labs CP2102/CP2104",
      kernelDriver: "cp210x",
    });
    expect(identifyUsbBridge({ usbVendorId: 0x0403, usbProductId: 0x6001 })).toEqual({
      chipName: "FTDI FT232R",
      kernelDriver: "ftdi_sio",
    });
    expect(identifyUsbBridge({ usbVendorId: 0x067b, usbProductId: 0x2303 })).toEqual({
      chipName: "Prolific PL2303",
      kernelDriver: "pl2303",
    });
    expect(identifyUsbBridge({ usbVendorId: 0x303a, usbProductId: 0x1001 })).toEqual({
      chipName: "Espressif Native USB",
      kernelDriver: "cdc_acm",
    });
    expect(identifyUsbBridge({ usbVendorId: 0x2341, usbProductId: 0x0043 })).toEqual({
      chipName: "Arduino Native USB",
      kernelDriver: "cdc_acm",
    });
    expect(identifyUsbBridge({ usbVendorId: 0xdead, usbProductId: 0xbeef })).toBeNull();
    expect(identifyUsbBridge(null)).toBeNull();
  });

  it("connects CH340 via WebUSB, binds /dev/ttyUSB0, runs monitor/upload, and detaches cleanly", async () => {
    let attached = false;
    const usbDetach = vi.fn(async () => {
      attached = false;
    });
    const usbAttach = vi.fn(async () => {
      attached = true;
      return 0;
    });
    const execInputs: Array<{ cmd: string; input?: string }> = [];

    const { vm, spawnCommands } = createMockKernelForSerial({
      usbAttach,
      usbDetach,
      onExec: (file, args, execOpts) => {
        const joined = args.join(" ");
        if (joined.includes("/sys/class/tty/ttyUSB*")) {
          return {
            stdout: attached ? "ttyUSB0\tch341-uart\n" : "",
            stderr: "",
            exitCode: 0,
            signal: null,
          };
        }
        execInputs.push({ cmd: `${file} ${joined}`, input: execOpts?.input });
        return { stdout: "", stderr: "", exitCode: 0, signal: null };
      },
    });

    const usbDevice = makeFakeWebUsbDevice(0x1a86, 0x7523, "USB2.0-Serial");
    const requestDevice = vi.fn(async () => usbDevice);
    const manager = new DevicePortManager({
      usbProvider: () => ({
        ...new EventTarget(),
        requestDevice,
        getDevices: async () => [usbDevice],
      }),
      usbBackendFactory: (dev) =>
        new FakeUsbBackend({ vendorId: dev.vendorId, productId: dev.productId }),
      ttyProbeIntervalMs: 5,
      ttyProbeTimeoutMs: 200,
    });
    manager.bindKernel(vm);

    const connected = await manager.requestAndConnectUsbDevice();
    expect(requestDevice).toHaveBeenCalledTimes(1);
    expect(connected).toMatchObject({
      slot: 0,
      transport: "webusb",
      portPath: "/dev/ttyUSB0",
      label: "USB 1a86:7523 USB2.0-Serial",
      usbInfo: { usbVendorId: 0x1a86, usbProductId: 0x7523 },
      driverName: "ch341-uart",
    });
    expect(typeof connected.connectionId).toBe("number");

    await manager.startMonitor(115200);
    expect(spawnCommands[0]?.args.join(" ")).toContain("/dev/ttyUSB0");

    await manager.sendMonitorInput("ping\n");
    expect(execInputs.some((e) => e.cmd.includes("/dev/ttyUSB0") && e.input === "ping\n")).toBe(
      true,
    );

    await manager.withExclusivePort(async (portPath) => {
      expect(portPath).toBe("/dev/ttyUSB0");
      expect(manager.isMonitorActive).toBe(false);
    });
    expect(manager.isMonitorActive).toBe(true);

    await manager.disconnectPort();
    expect(usbDetach).toHaveBeenCalledWith(0);
    expect(manager.board).toBeNull();
  });

  it("reports actionable errors when host OS owns WebUSB interface or no ttyUSB binds", async () => {
    const busyErr = Object.assign(new Error("Access denied"), { name: "SecurityError" });
    const { vm: busyVm } = createMockKernelForSerial({
      usbAttach: vi.fn(async () => {
        throw busyErr;
      }),
    });

    const busyMgr = new DevicePortManager({ ttyProbeIntervalMs: 5, ttyProbeTimeoutMs: 50 });
    busyMgr.bindKernel(busyVm);
    await expect(
      busyMgr.attachCustomUsbBackend(new FakeUsbBackend({ vendorId: 0x1a86, productId: 0x7523 }), {
        usbVendorId: 0x1a86,
        usbProductId: 0x7523,
      }),
    ).rejects.toThrow(/Click Connect…/);

    const usbDetach = vi.fn(async () => {});
    const { vm: timeoutVm } = createMockKernelForSerial({
      usbAttach: vi.fn(async () => 1),
      usbDetach,
      onExec: () => ({ stdout: "", stderr: "", exitCode: 0, signal: null }),
    });

    const timeoutMgr = new DevicePortManager({ ttyProbeIntervalMs: 5, ttyProbeTimeoutMs: 30 });
    timeoutMgr.bindKernel(timeoutVm);

    await expect(
      timeoutMgr.attachCustomUsbBackend(
        new FakeUsbBackend({ vendorId: 0x2341, productId: 0x0043 }),
        { usbVendorId: 0x2341, usbProductId: 0x0043 },
      ),
    ).rejects.toThrow(/CDC-ACM.*Click Connect…/);
    expect(usbDetach).toHaveBeenCalledWith(1);

    await expect(
      timeoutMgr.attachCustomUsbBackend(
        new FakeUsbBackend({ vendorId: 0x1a86, productId: 0x7523 }),
        { usbVendorId: 0x1a86, usbProductId: 0x7523 },
      ),
    ).rejects.toThrow(/ch341, cp210x, ftdi_sio, pl2303/);
    expect(usbDetach).toHaveBeenCalledTimes(2);
  });

  it("handles USB attach cancellation, exec failure cleanup, multi-interface selection, and expectedConnectionId guards", async () => {
    // 1. Delayed USB attach superseded by Web Serial must detach leaked USB slot and not overwrite Serial board
    const usbDetachRace = vi.fn(async () => {});
    let probeCount = 0;
    const { vm: raceVm } = createMockKernelForSerial({
      usbAttach: vi.fn(async () => 2),
      usbDetach: usbDetachRace,
      onExec: () => {
        probeCount += 1;
        return {
          stdout: probeCount >= 3 ? "ttyUSB0\tch341-uart\n" : "",
          stderr: "",
          exitCode: 0,
          signal: null,
        };
      },
    });
    const raceMgr = new DevicePortManager({
      backendFactory: () => new FakeSerialBackend(),
      ttyProbeIntervalMs: 15,
      ttyProbeTimeoutMs: 500,
    });
    raceMgr.bindKernel(raceVm);
    const pendingUsb = raceMgr.attachCustomUsbBackend(
      new FakeUsbBackend({ vendorId: 0x1a86, productId: 0x7523 }),
      { usbVendorId: 0x1a86, usbProductId: 0x7523 },
    );
    await new Promise((r) => setTimeout(r, 10));
    const serialBoard = await raceMgr.attachWebSerialPort(makeFakeWebSerialPort());
    await expect(pendingUsb).rejects.toThrow(/superseded|canceled/i);
    expect(usbDetachRace).toHaveBeenCalledWith(2);
    expect(raceMgr.board?.connectionId).toBe(serialBoard.connectionId);
    expect(raceMgr.board?.transport).toBe("webserial");

    // 2. Rejecting vm.exec during sysfs poll still detaches the acquired USB slot
    let callIdx = 0;
    const usbDetachPost = vi.fn(async () => {});
    const { vm: postErrVm } = createMockKernelForSerial({
      usbAttach: vi.fn(async () => 1),
      usbDetach: usbDetachPost,
      onExec: () => {
        callIdx += 1;
        if (callIdx >= 2) throw new Error("poll failed");
        return { stdout: "", stderr: "", exitCode: 0, signal: null };
      },
    });
    const postErrMgr = new DevicePortManager({ ttyProbeIntervalMs: 5, ttyProbeTimeoutMs: 50 });
    postErrMgr.bindKernel(postErrVm);
    await expect(
      postErrMgr.attachCustomUsbBackend(
        new FakeUsbBackend({ vendorId: 0x0403, productId: 0x6001 }),
        { usbVendorId: 0x0403, usbProductId: 0x6001 },
      ),
    ).rejects.toThrow("poll failed");
    expect(usbDetachPost).toHaveBeenCalledWith(1);

    // 3. Multi-interface FT2232 prefers UART interface 01 over JTAG interface 00
    let ftdiAttached = false;
    const { vm: ftdiVm } = createMockKernelForSerial({
      usbAttach: vi.fn(async () => {
        ftdiAttached = true;
        return 0;
      }),
      onExec: (_f, args) => {
        if (args.join(" ").includes("/sys/class/tty/ttyUSB*")) {
          return {
            stdout: ftdiAttached
              ? "ttyUSB0\tftdi_sio\t0403\t6010\t00\nttyUSB1\tftdi_sio\t0403\t6010\t01\n"
              : "",
            stderr: "",
            exitCode: 0,
            signal: null,
          };
        }
        return { stdout: "", stderr: "", exitCode: 0, signal: null };
      },
    });
    const ftdiMgr = new DevicePortManager({ ttyProbeIntervalMs: 5, ttyProbeTimeoutMs: 50 });
    ftdiMgr.bindKernel(ftdiVm);
    const ftdiBoard = await ftdiMgr.attachCustomUsbBackend(
      new FakeUsbBackend({ vendorId: 0x0403, productId: 0x6010 }),
      { usbVendorId: 0x0403, usbProductId: 0x6010 },
    );
    expect(ftdiBoard.portPath).toBe("/dev/ttyUSB1");

    // 4. unbindKernel clears board, withExclusivePort rejects when disconnected or expectedConnectionId mismatches
    ftdiMgr.unbindKernel();
    expect(ftdiMgr.board).toBeNull();
    await expect(ftdiMgr.withExclusivePort(async () => {})).rejects.toThrow(/No board connected/);

    raceMgr.bindKernel(ftdiVm);
    const wrongId = (raceMgr.board?.connectionId ?? 0) + 999;
    await expect(
      raceMgr.withExclusivePort(async () => {}, { expectedConnectionId: wrongId }),
    ).rejects.toThrow(/changed/);
  });
});
