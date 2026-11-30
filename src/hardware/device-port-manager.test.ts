import { describe, expect, it, vi } from "vitest";
import { FakeSerialBackend, SerialHost, type KernelHandle, type Subprocess, type WebSerialPort } from "unkernel/web";
import { DevicePortManager } from "./device-port-manager.ts";

function createMockKernelForSerial() {
  const serialHost = new SerialHost({
    ports: 4,
    send: () => {},
  });

  const events: string[] = [];
  let activeMonitorEndResolve: ((res: { type: "exit"; code: number }) => void) | null = null;
  let activeStdoutController: ReadableStreamDefaultController<Uint8Array> | null = null;

  const vm = {
    serial: serialHost,
    spawn: vi.fn(async (_file: string, _args: string[]) => {
      events.push("monitor:spawn");
      const stdout = new ReadableStream<Uint8Array>({
        start(ctrl) {
          activeStdoutController = ctrl;
          ctrl.enqueue(new TextEncoder().encode("boot tick\n"));
        },
      });
      const stderr = new ReadableStream<Uint8Array>({
        start(ctrl) {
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
    exec: vi.fn(async () => ({ stdout: "", stderr: "", exitCode: 0, signal: null })),
  };

  return { vm: vm as unknown as KernelHandle, serialHost, events };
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
    getSignals: async () => ({ clearToSend: true, dataCarrierDetect: false, dataSetReady: true, ringIndicator: false }),
  });
}

describe("DevicePortManager", () => {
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

    expect(events).toEqual([
      "monitor:spawn",
      "monitor:kill",
      "upload:run",
      "monitor:spawn",
    ]);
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
  });
});
