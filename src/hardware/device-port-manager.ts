import { isLinuxDesktop, LINUX_BOARD_ACCESS_URL } from "./linux-access.ts";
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
    chipFamily: "WCH CH340 / CH341",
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
  { vendorId: 0x1a86 }, // WCH CH340 / CH341 / CH9102 / CH343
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
    if (pid === 0x55d4) return { chipName: "WCH CH9102", kernelDriver: "cdc_acm" };
    if (pid === 0x5523) return { chipName: "WCH CH341", kernelDriver: "ch341" };
    if (pid === 0x55d3) return { chipName: "WCH CH343", kernelDriver: "cdc_acm" };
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
  connectionId: number;
  slot: number;
  transport: ConnectionTransport;
  portPath: string;
  label: string;
  usbInfo: UsbPortInfo;
  driverName?: string;
}

interface GuestUsbTtyEntry {
  name: string;
  driver: string;
  vendorHex?: string;
  productHex?: string;
  interfaceNumber?: string;
}

export interface DevicePortManagerOptions {
  serialProvider?: () => WebSerial | undefined;
  backendFactory?: (port: WebSerialPort) => SerialBackend;
  usbProvider?: () => WebUsb | undefined;
  usbBackendFactory?: (device: WebUsbDevice) => UsbBackend;
  ttyProbeTimeoutMs?: number;
  ttyProbeIntervalMs?: number;
  onMonitorError?: (message: string) => void;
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
  readonly #onMonitorError?: (message: string) => void;
  readonly #onLog?: (line: string) => void;
  readonly #maxRecentLines: number;

  #vm: KernelHandle | null = null;
  #connectedPort: WebSerialPort | null = null;
  #connectedUsbDevice: WebUsbDevice | null = null;
  #attachedSlot: number | null = null;
  #attachedTransport: ConnectionTransport | null = null;
  #boardInfo: ConnectedBoardInfo | null = null;
  #connectionSeq = 0;
  #connectionIdCounter = 0;
  #connectingSeq: number | null = null;
  #connecting = false;
  #pendingUsbAttach: { seq: number; vm: KernelHandle; slot: number } | null = null;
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
  readonly #connectingListeners = new Set<(connecting: boolean) => void>();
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
    this.#onMonitorError = opts.onMonitorError;
    this.#maxRecentLines = opts.maxRecentLines ?? 500;
    this.#onWantedRequest = opts.onWantedRequest;
  }

  #onWantedRequest?: (slot: number) => Promise<void>;

  get board(): ConnectedBoardInfo | null {
    return this.#boardInfo;
  }

  get isConnecting(): boolean {
    return this.#connecting;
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

  onConnectingChange(listener: (connecting: boolean) => void): () => void {
    this.#connectingListeners.add(listener);
    listener(this.#connecting);
    return () => {
      this.#connectingListeners.delete(listener);
    };
  }

  #setConnecting(seq: number | null, connecting: boolean): void {
    if (connecting) {
      this.#connectingSeq = seq;
      if (!this.#connecting) {
        this.#connecting = true;
        this.#emitConnecting();
      }
      return;
    }
    if (seq === null || this.#connectingSeq === seq) {
      this.#connectingSeq = null;
      if (this.#connecting) {
        this.#connecting = false;
        this.#emitConnecting();
      }
    }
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
        if (this.#attachedSlot !== null || this.#connecting) return;
        if (this.#pendingWantedPrompt) return;
        const handler =
          this.#onWantedRequest ??
          (async () => {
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
          this.#pendingUsbAttach &&
          this.#pendingUsbAttach.vm === vm &&
          state.slot === this.#pendingUsbAttach.slot &&
          !state.attached
        ) {
          this.#connectionSeq += 1;
          this.#pendingUsbAttach = null;
          return;
        }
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
      this.#attachBackendToKernel(
        this.#backendFactory(this.#connectedPort),
        this.#connectedPort.getInfo(),
      );
    } else if (this.#connectedUsbDevice) {
      const dev = this.#connectedUsbDevice;
      const seq = ++this.#connectionSeq;
      this.#setConnecting(seq, true);
      void this.#attachUsbBackendToKernel(
        seq,
        this.#usbBackendFactory(dev),
        { usbVendorId: dev.vendorId, usbProductId: dev.productId },
        usbDeviceLabel(dev),
      )
        .catch((err) => {
          this.#onLog?.(
            `[usb] Failed to reattach WebUSB device: ${err instanceof Error ? err.message : String(err)}`,
          );
        })
        .finally(() => {
          this.#setConnecting(seq, false);
        });
    }
  }

  unbindKernel(): void {
    this.#connectionSeq += 1;
    this.#setConnecting(null, false);
    const oldVm = this.#vm;
    const pending = this.#pendingUsbAttach;
    if (pending && pending.vm === oldVm) {
      this.#pendingUsbAttach = null;
      void oldVm?.usb?.detach(pending.slot).catch(() => undefined);
    }
    this.#unsubWanted?.();
    this.#unsubWanted = null;
    this.#unsubChange?.();
    this.#unsubChange = null;
    this.#unsubUsbChange?.();
    this.#unsubUsbChange = null;
    this.#monitorProc = null;
    this.#attachedSlot = null;
    this.#attachedTransport = null;
    if (this.#monitorActive) {
      this.#monitorActive = false;
      this.#emitMonitorState();
    }
    if (this.#boardInfo !== null) {
      this.#boardInfo = null;
      this.#emitBoardChange();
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
    const seq = ++this.#connectionSeq;
    this.#setConnecting(seq, true);
    try {
      await this.#disconnectInternal();
      if (this.#connectionSeq !== seq) {
        throw new Error("Serial connection request was superseded.");
      }
      this.#connectedPort = port;
      const info = port.getInfo();
      return this.#attachBackendToKernel(this.#backendFactory(port), info);
    } finally {
      this.#setConnecting(seq, false);
    }
  }

  attachCustomBackend(backend: SerialBackend, usbInfo: UsbPortInfo = {}): ConnectedBoardInfo {
    this.#connectionSeq += 1;
    this.#setConnecting(null, false);
    const pending = this.#pendingUsbAttach;
    if (pending) {
      this.#pendingUsbAttach = null;
      void pending.vm.usb?.detach(pending.slot).catch(() => undefined);
    }
    if (this.#attachedSlot !== null) {
      if (this.#attachedTransport === "webusb" && this.#vm?.usb) {
        void this.#vm.usb.detach(this.#attachedSlot).catch(() => undefined);
      } else if (this.#attachedTransport === "webserial" && this.#vm?.serial) {
        void this.#vm.serial.detach(this.#attachedSlot).catch(() => undefined);
      }
    }
    this.#attachedSlot = null;
    this.#attachedTransport = null;
    this.#connectedPort = null;
    this.#connectedUsbDevice = null;
    return this.#attachBackendToKernel(backend, usbInfo);
  }

  async requestAndConnectUsbDevice(): Promise<ConnectedBoardInfo> {
    const usb = this.#usbProvider();
    if (!usb) {
      throw new Error(
        "WebUSB is unavailable in this browser (requires Chromium over HTTPS or localhost).",
      );
    }
    const device = await usb.requestDevice({ filters: [...WEBUSB_BOARD_FILTERS] });
    return this.attachWebUsbDevice(device);
  }

  async attachWebUsbDevice(device: WebUsbDevice): Promise<ConnectedBoardInfo> {
    const seq = ++this.#connectionSeq;
    this.#setConnecting(seq, true);
    try {
      await this.#disconnectInternal();
      if (this.#connectionSeq !== seq) {
        throw new Error("USB connection request was superseded.");
      }
      this.#connectedUsbDevice = device;
      const usbInfo: UsbPortInfo = {
        usbVendorId: device.vendorId,
        usbProductId: device.productId,
      };
      return await this.#attachUsbBackendToKernel(
        seq,
        this.#usbBackendFactory(device),
        usbInfo,
        usbDeviceLabel(device),
      );
    } finally {
      this.#setConnecting(seq, false);
    }
  }

  async attachCustomUsbBackend(
    backend: UsbBackend,
    usbInfo: UsbPortInfo = {},
    label?: string,
  ): Promise<ConnectedBoardInfo> {
    const seq = ++this.#connectionSeq;
    this.#setConnecting(seq, true);
    try {
      await this.#disconnectInternal();
      if (this.#connectionSeq !== seq) {
        throw new Error("USB connection request was superseded.");
      }
      return await this.#attachUsbBackendToKernel(
        seq,
        backend,
        usbInfo,
        label ?? serialPortLabel(usbInfo),
      );
    } finally {
      this.#setConnecting(seq, false);
    }
  }

  #attachBackendToKernel(backend: SerialBackend, usbInfo: UsbPortInfo): ConnectedBoardInfo {
    const label = serialPortLabel(usbInfo);
    const connectionId = ++this.#connectionIdCounter;
    if (!this.#vm?.serial) {
      const board: ConnectedBoardInfo = {
        connectionId,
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
      connectionId,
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

  async #listGuestUsbTtys(vm: KernelHandle): Promise<Map<string, GuestUsbTtyEntry>> {
    const res = await vm.exec("bash", [
      "-lc",
      'for d in /sys/class/tty/ttyUSB*; do [ -e "$d" ] || continue; drv=$(basename "$(readlink -f "$d/device/driver" 2>/dev/null || true)" 2>/dev/null || true); devpath=$(readlink -f "$d/device" 2>/dev/null || true); iface=""; vid=""; pid=""; cur="$devpath"; for _ in 1 2 3 4; do [ -n "$cur" ] && [ "$cur" != "/" ] || break; [ -z "$iface" ] && [ -r "$cur/bInterfaceNumber" ] && iface=$(cat "$cur/bInterfaceNumber" 2>/dev/null || true); [ -z "$vid" ] && [ -r "$cur/idVendor" ] && vid=$(cat "$cur/idVendor" 2>/dev/null || true); [ -z "$pid" ] && [ -r "$cur/idProduct" ] && pid=$(cat "$cur/idProduct" 2>/dev/null || true); cur=$(dirname "$cur"); done; printf "%s\\t%s\\t%s\\t%s\\t%s\\n" "$(basename "$d")" "$drv" "$vid" "$pid" "$iface"; done',
    ]);
    const ttys = new Map<string, GuestUsbTtyEntry>();
    if (res.exitCode !== 0) return ttys;
    for (const rawLine of res.stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const [name, driver = "", vidRaw = "", pidRaw = "", ifaceRaw = ""] = line.split("\t");
      if (name && /^ttyUSB\d+$/.test(name)) {
        ttys.set(name, {
          name,
          driver,
          ...(vidRaw ? { vendorHex: vidRaw.toLowerCase() } : {}),
          ...(pidRaw ? { productHex: pidRaw.toLowerCase() } : {}),
          ...(ifaceRaw ? { interfaceNumber: ifaceRaw.toLowerCase() } : {}),
        });
      }
    }
    return ttys;
  }

  #selectBoundUsbTty(
    candidates: readonly GuestUsbTtyEntry[],
    usbInfo: UsbPortInfo,
  ): GuestUsbTtyEntry | null {
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0]!;

    const expectedVid =
      usbInfo.usbVendorId !== undefined
        ? usbInfo.usbVendorId.toString(16).padStart(4, "0").toLowerCase()
        : undefined;
    const expectedPid =
      usbInfo.usbProductId !== undefined
        ? usbInfo.usbProductId.toString(16).padStart(4, "0").toLowerCase()
        : undefined;

    let pool = [...candidates];
    if (expectedVid) {
      const vidMatches = pool.filter(
        (c) =>
          c.vendorHex === expectedVid &&
          (!expectedPid || !c.productHex || c.productHex === expectedPid),
      );
      if (vidMatches.length > 0) pool = vidMatches;
    }

    if (pool.length > 1) {
      const summary = pool
        .map((c) => `/dev/${c.name}${c.interfaceNumber ? ` (if${c.interfaceNumber})` : ""}`)
        .join(", ");
      this.#onLog?.(`[usb] Multiple serial interfaces bound: ${summary}`);

      // FTDI dual/quad bridges (FT2232/FT4232) commonly reserve interface 00 for MPSSE/JTAG
      // and interface 01+ for UART.
      if (
        usbInfo.usbVendorId === 0x0403 &&
        (usbInfo.usbProductId === 0x6010 || usbInfo.usbProductId === 0x6011)
      ) {
        const uartIface =
          pool.find((c) => c.interfaceNumber === "01") ??
          pool.find((c) => c.interfaceNumber !== undefined && c.interfaceNumber !== "00");
        if (uartIface) return uartIface;
      }
    }

    return pool[0] ?? null;
  }

  async #attachUsbBackendToKernel(
    seq: number,
    backend: UsbBackend,
    usbInfo: UsbPortInfo,
    label: string,
  ): Promise<ConnectedBoardInfo> {
    const vm = this.#vm;
    if (!vm?.usb) {
      throw new Error("Linux VM USB subsystem is not ready yet.");
    }

    let slot: number | null = null;
    let committed = false;

    try {
      const beforeTtys = await this.#listGuestUsbTtys(vm);
      if (this.#connectionSeq !== seq || this.#vm !== vm) {
        throw new Error("USB connection was canceled or superseded.");
      }

      try {
        slot = await vm.usb.attach(backend);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const errName = err instanceof Error ? err.name : "";
        if (
          errName === "SecurityError" ||
          errName === "NetworkError" ||
          /claim|busy|protected|access denied|unable to claim/i.test(msg)
        ) {
          const linuxHint = isLinuxDesktop()
            ? ` On Linux, the browser may also lack permission to open the board: ${LINUX_BOARD_ACCESS_URL}`
            : "";
          throw new Error(
            `Host OS already claimed this USB serial interface (${msg}). Use Web Serial instead, or detach the host driver to use Direct USB.${linuxHint}`,
          );
        }
        throw err;
      }

      if (this.#connectionSeq !== seq || this.#vm !== vm) {
        throw new Error("USB connection was canceled or superseded.");
      }
      this.#pendingUsbAttach = { seq, vm, slot };

      const deadline = Date.now() + this.#ttyProbeTimeoutMs;
      let boundTty: GuestUsbTtyEntry | null = null;
      while (true) {
        const afterTtys = await this.#listGuestUsbTtys(vm);
        if (this.#connectionSeq !== seq || this.#vm !== vm) {
          throw new Error("USB connection was canceled or superseded.");
        }
        const newTtys: GuestUsbTtyEntry[] = [];
        for (const entry of afterTtys.values()) {
          if (!beforeTtys.has(entry.name)) {
            newTtys.push(entry);
          }
        }
        boundTty = this.#selectBoundUsbTty(newTtys, usbInfo);
        if (boundTty || Date.now() >= deadline) break;
        await new Promise<void>((resolve) => setTimeout(resolve, this.#ttyProbeIntervalMs));
        if (this.#connectionSeq !== seq || this.#vm !== vm) {
          throw new Error("USB connection was canceled or superseded.");
        }
      }

      if (!boundTty) {
        const bridge = identifyUsbBridge(usbInfo);
        if (bridge?.kernelDriver === "cdc_acm") {
          throw new Error(
            `${bridge.chipName} uses native USB CDC-ACM / ch343, not a bundled USB-UART driver. Connect with Web Serial (/dev/ttyACM0) instead.`,
          );
        }
        throw new Error(
          `USB device attached to unkernel, but no /dev/ttyUSB* driver bound within ${this.#ttyProbeTimeoutMs}ms (built-in drivers: ch341, cp210x, ftdi_sio, pl2303). Try Web Serial if the host OS already exposes a serial port.`,
        );
      }

      if (this.#connectionSeq !== seq || this.#vm !== vm) {
        throw new Error("USB connection was canceled or superseded.");
      }

      const bridge = identifyUsbBridge(usbInfo);
      const driverName = boundTty.driver || bridge?.kernelDriver || "usbserial";
      const connectionId = ++this.#connectionIdCounter;
      const board: ConnectedBoardInfo = {
        connectionId,
        slot,
        transport: "webusb",
        portPath: `/dev/${boundTty.name}`,
        label,
        usbInfo,
        driverName,
      };
      this.#pendingUsbAttach = null;
      this.#attachedSlot = slot;
      this.#attachedTransport = "webusb";
      this.#boardInfo = board;
      committed = true;
      this.#emitBoardChange();
      return board;
    } finally {
      if (this.#pendingUsbAttach?.seq === seq) {
        this.#pendingUsbAttach = null;
      }
      if (!committed) {
        if (slot !== null) {
          await vm.usb.detach(slot).catch(() => undefined);
        }
        if (this.#connectionSeq === seq) {
          this.#connectedUsbDevice = null;
        }
      }
    }
  }

  async #disconnectInternal(): Promise<void> {
    await this.stopMonitor();
    const pending = this.#pendingUsbAttach;
    if (pending) {
      this.#pendingUsbAttach = null;
      await pending.vm.usb?.detach(pending.slot).catch(() => undefined);
    }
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
    if (this.#boardInfo !== null) {
      this.#boardInfo = null;
      this.#emitBoardChange();
    }
  }

  async disconnectPort(): Promise<void> {
    this.#connectionSeq += 1;
    this.#setConnecting(null, false);
    await this.#disconnectInternal();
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

    const safeBaud =
      Number.isFinite(baudRate) && baudRate > 0 ? Math.floor(baudRate) : this.#monitorBaudRate;
    this.#monitorBaudRate = safeBaud;
    const quotedDev = `'${this.#boardInfo.portPath.replace(/'/g, "'\\''")}'`;
    const proc = await this.#vm.spawn(
      "bash",
      ["-lc", `stty -F ${quotedDev} ${safeBaud} raw -echo -hupcl && exec cat ${quotedDev}`],
      { pty: false },
    );

    this.#monitorProc = proc;
    this.#monitorActive = true;
    this.#emitMonitorState();

    void this.#pumpMonitorOutput(proc);
  }

  async #pumpMonitorOutput(proc: Subprocess): Promise<void> {
    const readStream = async (stream: ReadableStream<Uint8Array>, emit: (text: string) => void) => {
      const decoder = new TextDecoder();
      const reader = stream.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          if (chunk && this.#monitorProc === proc) emit(chunk);
        }
        const tail = decoder.decode();
        if (tail && this.#monitorProc === proc) emit(tail);
      } catch {
        // Stream aborted when monitor stops.
      } finally {
        reader.releaseLock();
      }
    };

    await Promise.all([
      readStream(proc.stdout, (text) => this.#pushMonitorText(text)),
      readStream(proc.stderr, (text) => this.#onMonitorError?.(text)),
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
    const quotedDev = `'${this.#boardInfo.portPath.replace(/'/g, "'\\''")}'`;
    await this.#vm.exec("sh", ["-c", `cat > ${quotedDev}`], { input: text });
  }

  async withExclusivePort<T>(
    fn: (portPath: string) => Promise<T>,
    options?: { expectedConnectionId?: number },
  ): Promise<T> {
    const board = this.#boardInfo;
    if (!board) {
      throw new Error("No board connected on USB or Web Serial.");
    }
    if (
      options?.expectedConnectionId !== undefined &&
      board.connectionId !== options.expectedConnectionId
    ) {
      throw new Error("Connected board changed before port access could begin.");
    }

    const capturedConnectionId = board.connectionId;
    const wasMonitoring = this.#monitorActive;
    const savedBaud = this.#monitorBaudRate;
    const portPath = board.portPath;

    if (wasMonitoring) {
      await this.stopMonitor();
    }

    try {
      return await fn(portPath);
    } finally {
      if (
        wasMonitoring &&
        this.#vm &&
        this.#boardInfo &&
        this.#boardInfo.connectionId === capturedConnectionId
      ) {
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

  #emitConnecting(): void {
    for (const listener of this.#connectingListeners) {
      listener(this.#connecting);
    }
  }

  #emitMonitorState(): void {
    for (const listener of this.#monitorStateListeners) {
      listener(this.#monitorActive);
    }
  }
}
