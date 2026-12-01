import {
  serialPortLabel,
  usbDeviceLabel,
  webSerial,
  webSerialBackend,
  webUsb,
  webUsbBackend,
  type KernelHandle,
  type SerialBackend,
  type Subprocess,
  type UsbBackend,
  type WebSerial,
  type WebSerialPort,
  type WebUsb,
  type WebUsbDevice,
} from "unkernel/web";
import type { UsbPortInfo } from "../toolchain/arduino-cli.ts";

export type ConnectionTransport = "webserial" | "webusb";

export interface BuiltinUsbDriverSpec {
  kernelDriver: "ch341" | "cp210x" | "ftdi_sio" | "pl2303";
  chipFamily: string;
  vendorId: number;
  commonBoards: string;
}

export const BUILTIN_USB_SERIAL_DRIVERS: readonly BuiltinUsbDriverSpec[] = [
  {
    kernelDriver: "ch341",
    chipFamily: "WCH CH340 / CH341 / CH9102",
    vendorId: 0x1a86,
    commonBoards: "Arduino Nano clones, ESP32 DevKit, NodeMCU",
  },
  {
    kernelDriver: "cp210x",
    chipFamily: "Silicon Labs CP2102 / CP2104 / CP210x",
    vendorId: 0x10c4,
    commonBoards: "ESP32 DevKit, Feather HUZZAH32",
  },
  {
    kernelDriver: "ftdi_sio",
    chipFamily: "FTDI FT232R / FT2232 / FT231X",
    vendorId: 0x0403,
    commonBoards: "Classic Arduino Nano, Pro Mini adapters, ESP-Prog",
  },
  {
    kernelDriver: "pl2303",
    chipFamily: "Prolific PL2303",
    vendorId: 0x067b,
    commonBoards: "USB-to-TTL UART cables",
  },
];

export const WEBUSB_BOARD_FILTERS: ReadonlyArray<{ vendorId: number }> = [
  { vendorId: 0x1a86 }, // WCH CH340 / CH341 / CH9102
  { vendorId: 0x10c4 }, // Silicon Labs CP210x
  { vendorId: 0x0403 }, // FTDI FT232 / FT2232 / FT231X
  { vendorId: 0x067b }, // Prolific PL2303
  { vendorId: 0x2341 }, // Arduino SA
  { vendorId: 0x2a03 }, // Arduino.org
  { vendorId: 0x303a }, // Espressif
];

export interface UsbBridgeInfo {
  chipName: string;
  kernelDriver: string;
}

export function identifyUsbBridge(info: UsbPortInfo | null | undefined): UsbBridgeInfo | null {
  if (!info || info.usbVendorId === undefined) return null;
  const vid = info.usbVendorId;
  const pid = info.usbProductId;

  if (vid === 0x1a86) {
    if (pid === 0x55d4) return { chipName: "WCH CH9102", kernelDriver: "ch341" };
    if (pid === 0x5523) return { chipName: "WCH CH341", kernelDriver: "ch341" };
    if (pid === 0x55d3) return { chipName: "WCH CH343", kernelDriver: "ch341" };
    return { chipName: "WCH CH340", kernelDriver: "ch341" };
  }
  if (vid === 0x10c4) {
    if (pid === 0xea60) return { chipName: "Silicon Labs CP2102/CP2104", kernelDriver: "cp210x" };
    return { chipName: "Silicon Labs CP210x", kernelDriver: "cp210x" };
  }
  if (vid === 0x0403) {
    if (pid === 0x6001) return { chipName: "FTDI FT232R", kernelDriver: "ftdi_sio" };
    if (pid === 0x6010) return { chipName: "FTDI FT2232", kernelDriver: "ftdi_sio" };
    if (pid === 0x6015) return { chipName: "FTDI FT231X", kernelDriver: "ftdi_sio" };
    return { chipName: "FTDI USB-UART", kernelDriver: "ftdi_sio" };
  }
  if (vid === 0x067b) {
    return { chipName: "Prolific PL2303", kernelDriver: "pl2303" };
  }
  if (vid === 0x303a) {
    return { chipName: "Espressif Native USB", kernelDriver: "cdc_acm" };
  }
  if (vid === 0x2341 || vid === 0x2a03) {
    return { chipName: "Arduino Native USB", kernelDriver: "cdc_acm" };
  }
  return null;
}

export interface ConnectedBoardInfo {
  slot: number;
  transport: ConnectionTransport;
  portPath: string;
  label: string;
  usbInfo: UsbPortInfo;
  driverName?: string;
}

export interface DevicePortManagerOptions {
  serialProvider?: () => WebSerial | undefined;
  backendFactory?: (port: WebSerialPort) => SerialBackend;
  usbProvider?: () => WebUsb | undefined;
  usbBackendFactory?: (device: WebUsbDevice) => UsbBackend;
  ttyProbeTimeoutMs?: number;
  ttyProbeIntervalMs?: number;
  onLog?: (line: string) => void;
  onWantedRequest?: (slot: number) => Promise<void>;
  maxRecentLines?: number;
}

export class DevicePortManager {
  readonly #serialProvider: () => WebSerial | undefined;
  readonly #backendFactory: (port: WebSerialPort) => SerialBackend;
  readonly #usbProvider: () => WebUsb | undefined;
  readonly #usbBackendFactory: (device: WebUsbDevice) => UsbBackend;
  readonly #ttyProbeTimeoutMs: number;
  readonly #ttyProbeIntervalMs: number;
  readonly #onLog?: (line: string) => void;
  readonly #maxRecentLines: number;

  #vm: KernelHandle | null = null;
  #connectedPort: WebSerialPort | null = null;
  #connectedUsbDevice: WebUsbDevice | null = null;
  #attachedSlot: number | null = null;
  #attachedTransport: ConnectionTransport | null = null;
  #boardInfo: ConnectedBoardInfo | null = null;
  #monitorProc: Subprocess | null = null;
  #monitorActive = false;
  #monitorBaudRate = 115200;
  #unsubWanted: (() => void) | null = null;
  #unsubChange: (() => void) | null = null;
  #unsubUsbChange: (() => void) | null = null;
  #pendingWantedPrompt: Promise<void> | null = null;
  #recentLines: string[] = [];
  #partialLine = "";

  readonly #boardListeners = new Set<(board: ConnectedBoardInfo | null) => void>();
  readonly #monitorStateListeners = new Set<(active: boolean) => void>();
  readonly #monitorDataListeners = new Set<(text: string) => void>();

  constructor(opts: DevicePortManagerOptions = {}) {
    this.#serialProvider = opts.serialProvider ?? (() => webSerial());
    this.#backendFactory = opts.backendFactory ?? ((port) => webSerialBackend(port));
    this.#usbProvider = opts.usbProvider ?? (() => webUsb());
    this.#usbBackendFactory = opts.usbBackendFactory ?? ((device) => webUsbBackend(device));
    this.#ttyProbeTimeoutMs = opts.ttyProbeTimeoutMs ?? 4000;
    this.#ttyProbeIntervalMs = opts.ttyProbeIntervalMs ?? 120;
    this.#onLog = opts.onLog;
    this.#maxRecentLines = opts.maxRecentLines ?? 500;
    this.#onWantedRequest = opts.onWantedRequest;
  }

  #onWantedRequest?: (slot: number) => Promise<void>;

  get board(): ConnectedBoardInfo | null {
    return this.#boardInfo;
  }

  get isMonitorActive(): boolean {
    return this.#monitorActive;
  }

  get monitorBaudRate(): number {
    return this.#monitorBaudRate;
  }

  getRecentLines(): readonly string[] {
    return this.#recentLines;
  }

  onBoardChange(listener: (board: ConnectedBoardInfo | null) => void): () => void {
    this.#boardListeners.add(listener);
    listener(this.#boardInfo);
    return () => {
      this.#boardListeners.delete(listener);
    };
  }

  onMonitorStateChange(listener: (active: boolean) => void): () => void {
    this.#monitorStateListeners.add(listener);
    listener(this.#monitorActive);
    return () => {
      this.#monitorStateListeners.delete(listener);
    };
  }

  onMonitorData(listener: (text: string) => void): () => void {
    this.#monitorDataListeners.add(listener);
    return () => {
      this.#monitorDataListeners.delete(listener);
    };
  }

  bindKernel(vm: KernelHandle): void {
    this.unbindKernel();
    this.#vm = vm;
    const serial = vm.serial;
    if (serial) {
      this.#unsubChange = serial.onChange((state) => {
        if (
          this.#attachedTransport === "webserial" &&
          this.#attachedSlot !== null &&
          state.slot === this.#attachedSlot &&
          !state.attached
        ) {
          this.#boardInfo = null;
          this.#attachedSlot = null;
          this.#attachedTransport = null;
          this.#connectedPort = null;
          this.#emitBoardChange();
          void this.stopMonitor();
        }
      });

      this.#unsubWanted = serial.onWanted((slot) => {
        if (this.#attachedSlot !== null) return;
        if (this.#pendingWantedPrompt) return;
        const handler = this.#onWantedRequest ?? (async () => {
          await this.requestAndConnectPort();
        });
        this.#pendingWantedPrompt = handler(slot)
          .catch((err) => {
            this.#onLog?.(
              `[serial] Port request canceled or failed: ${err instanceof Error ? err.message : String(err)}`,
            );
          })
          .finally(() => {
            this.#pendingWantedPrompt = null;
          });
      });
    }

    const usb = vm.usb;
    if (usb) {
      this.#unsubUsbChange = usb.onChange((state) => {
        if (
          this.#attachedTransport === "webusb" &&
          this.#attachedSlot !== null &&
          state.slot === this.#attachedSlot &&
          !state.attached
        ) {
          this.#boardInfo = null;
          this.#attachedSlot = null;
          this.#attachedTransport = null;
          this.#connectedUsbDevice = null;
          this.#emitBoardChange();
          void this.stopMonitor();
        }
      });
    }

    if (this.#connectedPort) {
      this.#attachBackendToKernel(this.#backendFactory(this.#connectedPort), this.#connectedPort.getInfo());
    } else if (this.#connectedUsbDevice) {
      const dev = this.#connectedUsbDevice;
      void this.#attachUsbBackendToKernel(
        this.#usbBackendFactory(dev),
        { usbVendorId: dev.vendorId, usbProductId: dev.productId },
        usbDeviceLabel(dev),
      ).catch((err) => {
        this.#onLog?.(
          `[usb] Failed to reattach WebUSB device: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }
  }

  unbindKernel(): void {
    this.#unsubWanted?.();
    this.#unsubWanted = null;
    this.#unsubChange?.();
    this.#unsubChange = null;
    this.#unsubUsbChange?.();
    this.#unsubUsbChange = null;
    this.#monitorProc = null;
    if (this.#monitorActive) {
      this.#monitorActive = false;
      this.#emitMonitorState();
    }
    this.#vm = null;
  }

  async requestAndConnectPort(): Promise<ConnectedBoardInfo> {
    const serial = this.#serialProvider();
    if (!serial) {
      throw new Error("Web Serial is unavailable in this browser (requires desktop Chromium).");
    }
    const port = await serial.requestPort();
    return this.attachWebSerialPort(port);
  }

  async attachWebSerialPort(port: WebSerialPort): Promise<ConnectedBoardInfo> {
    await this.disconnectPort();
    this.#connectedPort = port;
    const info = port.getInfo();
    return this.#attachBackendToKernel(this.#backendFactory(port), info);
  }

  attachCustomBackend(backend: SerialBackend, usbInfo: UsbPortInfo = {}): ConnectedBoardInfo {
    if (this.#attachedTransport === "webusb" && this.#attachedSlot !== null && this.#vm?.usb) {
      void this.#vm.usb.detach(this.#attachedSlot).catch(() => undefined);
    }
    this.#connectedPort = null;
    this.#connectedUsbDevice = null;
    return this.#attachBackendToKernel(backend, usbInfo);
  }

  async requestAndConnectUsbDevice(): Promise<ConnectedBoardInfo> {
    const usb = this.#usbProvider();
    if (!usb) {
      throw new Error("WebUSB is unavailable in this browser (requires Chromium over HTTPS or localhost).");
    }
    const device = await usb.requestDevice({ filters: [...WEBUSB_BOARD_FILTERS] });
    return this.attachWebUsbDevice(device);
  }

  async attachWebUsbDevice(device: WebUsbDevice): Promise<ConnectedBoardInfo> {
    await this.disconnectPort();
    this.#connectedUsbDevice = device;
    const usbInfo: UsbPortInfo = {
      usbVendorId: device.vendorId,
      usbProductId: device.productId,
    };
    return this.#attachUsbBackendToKernel(
      this.#usbBackendFactory(device),
      usbInfo,
      usbDeviceLabel(device),
    );
  }

  async attachCustomUsbBackend(
    backend: UsbBackend,
    usbInfo: UsbPortInfo = {},
    label?: string,
  ): Promise<ConnectedBoardInfo> {
    await this.disconnectPort();
    return this.#attachUsbBackendToKernel(backend, usbInfo, label ?? serialPortLabel(usbInfo));
  }

  #attachBackendToKernel(backend: SerialBackend, usbInfo: UsbPortInfo): ConnectedBoardInfo {
    const label = serialPortLabel(usbInfo);
    if (!this.#vm?.serial) {
      const board: ConnectedBoardInfo = {
        slot: 0,
        transport: "webserial",
        portPath: "/dev/ttyACM0",
        label,
        usbInfo,
        driverName: "webserial",
      };
      this.#boardInfo = board;
      this.#emitBoardChange();
      return board;
    }
    const slot = this.#vm.serial.attach(backend, 0);
    const board: ConnectedBoardInfo = {
      slot,
      transport: "webserial",
      portPath: `/dev/ttyACM${slot}`,
      label,
      usbInfo,
      driverName: "webserial",
    };
    this.#attachedSlot = slot;
    this.#attachedTransport = "webserial";
    this.#boardInfo = board;
    this.#emitBoardChange();
    return board;
  }

  async #listGuestUsbTtys(vm: KernelHandle): Promise<Map<string, string>> {
    const res = await vm.exec("bash", [
      "-lc",
      'for d in /sys/class/tty/ttyUSB*; do [ -e "$d" ] || continue; drv=$(basename "$(readlink -f "$d/device/driver" 2>/dev/null || true)" 2>/dev/null || true); printf "%s\\t%s\\n" "$(basename "$d")" "$drv"; done',
    ]);
    const ttys = new Map<string, string>();
    if (res.exitCode !== 0) return ttys;
    for (const rawLine of res.stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const [name, driver = ""] = line.split("\t");
      if (name && /^ttyUSB\d+$/.test(name)) {
        ttys.set(name, driver);
      }
    }
    return ttys;
  }

  async #attachUsbBackendToKernel(
    backend: UsbBackend,
    usbInfo: UsbPortInfo,
    label: string,
  ): Promise<ConnectedBoardInfo> {
    const vm = this.#vm;
    if (!vm?.usb) {
      throw new Error("Linux VM USB subsystem is not ready yet.");
    }

    const beforeTtys = await this.#listGuestUsbTtys(vm);
    let slot: number;
    try {
      slot = await vm.usb.attach(backend);
    } catch (err) {
      this.#connectedUsbDevice = null;
      const msg = err instanceof Error ? err.message : String(err);
      const errName = err instanceof Error ? err.name : "";
      if (
        errName === "SecurityError" ||
        errName === "NetworkError" ||
        /claim|busy|protected|access denied|unable to claim/i.test(msg)
      ) {
        throw new Error(
          `Host OS already claimed this USB serial interface (${msg}). Use Web Serial instead, or detach the host driver to use Direct USB.`,
        );
      }
      throw err;
    }

    const deadline = Date.now() + this.#ttyProbeTimeoutMs;
    let boundTty: { name: string; driver: string } | null = null;
    while (true) {
      const afterTtys = await this.#listGuestUsbTtys(vm);
      for (const [name, driver] of afterTtys.entries()) {
        if (!beforeTtys.has(name)) {
          boundTty = { name, driver };
          break;
        }
      }
      if (boundTty || Date.now() >= deadline) break;
      await new Promise<void>((resolve) => setTimeout(resolve, this.#ttyProbeIntervalMs));
    }

    if (!boundTty) {
      await vm.usb.detach(slot).catch(() => undefined);
      this.#connectedUsbDevice = null;
      const bridge = identifyUsbBridge(usbInfo);
      if (bridge?.kernelDriver === "cdc_acm") {
        throw new Error(
          `${bridge.chipName} uses native USB CDC-ACM, not a USB-UART bridge. Connect with Web Serial (/dev/ttyACM0) instead.`,
        );
      }
      throw new Error(
        `USB device attached to unkernel, but no /dev/ttyUSB* driver bound within ${this.#ttyProbeTimeoutMs}ms (built-in drivers: ch341, cp210x, ftdi_sio, pl2303). Try Web Serial if the host OS already exposes a serial port.`,
      );
    }

    const bridge = identifyUsbBridge(usbInfo);
    const driverName = boundTty.driver || bridge?.kernelDriver || "usbserial";
    const board: ConnectedBoardInfo = {
      slot,
      transport: "webusb",
      portPath: `/dev/${boundTty.name}`,
      label,
      usbInfo,
      driverName,
    };
    this.#attachedSlot = slot;
    this.#attachedTransport = "webusb";
    this.#boardInfo = board;
    this.#emitBoardChange();
    return board;
  }

  async disconnectPort(): Promise<void> {
    await this.stopMonitor();
    if (this.#attachedSlot !== null) {
      if (this.#attachedTransport === "webusb" && this.#vm?.usb) {
        await this.#vm.usb.detach(this.#attachedSlot).catch(() => undefined);
      } else if (this.#vm?.serial) {
        await this.#vm.serial.detach(this.#attachedSlot).catch(() => undefined);
      }
    }
    this.#attachedSlot = null;
    this.#attachedTransport = null;
    this.#connectedPort = null;
    this.#connectedUsbDevice = null;
    this.#boardInfo = null;
    this.#emitBoardChange();
  }

  async startMonitor(baudRate = this.#monitorBaudRate): Promise<void> {
    if (!this.#vm) {
      throw new Error("Linux VM is not running yet.");
    }
    if (!this.#boardInfo) {
      throw new Error("No board connected on USB or Web Serial.");
    }
    if (this.#monitorActive) {
      if (baudRate === this.#monitorBaudRate) return;
      await this.stopMonitor();
    }

    this.#monitorBaudRate = baudRate;
    const dev = this.#boardInfo.portPath;
    const proc = await this.#vm.spawn(
      "bash",
      ["-lc", `stty -F ${dev} ${baudRate} raw -echo -hupcl && exec cat ${dev}`],
      { pty: false },
    );

    this.#monitorProc = proc;
    this.#monitorActive = true;
    this.#emitMonitorState();

    void this.#pumpMonitorOutput(proc);
  }

  async #pumpMonitorOutput(proc: Subprocess): Promise<void> {
    const decOut = new TextDecoder();
    const decErr = new TextDecoder();

    const readStream = async (stream: ReadableStream<Uint8Array>, decoder: TextDecoder) => {
      const reader = stream.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          if (chunk) this.#pushMonitorText(chunk);
        }
        const tail = decoder.decode();
        if (tail) this.#pushMonitorText(tail);
      } catch {
        // Stream aborted when monitor stops.
      } finally {
        reader.releaseLock();
      }
    };

    await Promise.all([
      readStream(proc.stdout, decOut),
      readStream(proc.stderr, decErr),
      proc.ended.catch(() => undefined),
    ]);

    if (this.#monitorProc === proc) {
      this.#monitorProc = null;
      this.#monitorActive = false;
      this.#emitMonitorState();
    }
  }

  #pushMonitorText(text: string): void {
    const combined = this.#partialLine + text;
    const lines = combined.split(/\r?\n/);
    this.#partialLine = lines.pop() ?? "";
    if (lines.length > 0) {
      this.#recentLines.push(...lines);
      if (this.#recentLines.length > this.#maxRecentLines) {
        this.#recentLines = this.#recentLines.slice(-this.#maxRecentLines);
      }
    }
    for (const listener of this.#monitorDataListeners) {
      listener(text);
    }
  }

  async stopMonitor(): Promise<void> {
    const proc = this.#monitorProc;
    if (!proc) {
      if (this.#monitorActive) {
        this.#monitorActive = false;
        this.#emitMonitorState();
      }
      return;
    }

    this.#monitorProc = null;
    this.#monitorActive = false;
    this.#emitMonitorState();

    proc.kill("SIGTERM");
    await Promise.race([
      proc.ended.catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
  }

  async sendMonitorInput(text: string): Promise<void> {
    if (!this.#vm || !this.#boardInfo) {
      throw new Error("No board connected.");
    }
    const dev = this.#boardInfo.portPath;
    await this.#vm.exec("sh", ["-c", `cat > ${dev}`], { input: text });
  }

  async withExclusivePort<T>(fn: (portPath: string) => Promise<T>): Promise<T> {
    const wasMonitoring = this.#monitorActive;
    const savedBaud = this.#monitorBaudRate;
    const portPath = this.#boardInfo?.portPath ?? "/dev/ttyACM0";

    if (wasMonitoring) {
      await this.stopMonitor();
    }

    try {
      return await fn(portPath);
    } finally {
      if (wasMonitoring && this.#boardInfo && this.#vm) {
        await this.startMonitor(savedBaud).catch((err) => {
          this.#onLog?.(
            `[serial] Failed to resume monitor: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
      }
    }
  }

  #emitBoardChange(): void {
    for (const listener of this.#boardListeners) {
      listener(this.#boardInfo);
    }
  }

  #emitMonitorState(): void {
    for (const listener of this.#monitorStateListeners) {
      listener(this.#monitorActive);
    }
  }
}
