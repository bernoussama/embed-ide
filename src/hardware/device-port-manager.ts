import {
  serialPortLabel,
  webSerial,
  webSerialBackend,
  type KernelHandle,
  type SerialBackend,
  type Subprocess,
  type WebSerial,
  type WebSerialPort,
} from "unkernel/web";
import type { UsbPortInfo } from "../toolchain/arduino-cli.ts";

export interface ConnectedBoardInfo {
  slot: number;
  label: string;
  usbInfo: UsbPortInfo;
}

export interface DevicePortManagerOptions {
  serialProvider?: () => WebSerial | undefined;
  backendFactory?: (port: WebSerialPort) => SerialBackend;
  onLog?: (line: string) => void;
  onWantedRequest?: (slot: number) => Promise<void>;
  maxRecentLines?: number;
}

export class DevicePortManager {
  readonly #serialProvider: () => WebSerial | undefined;
  readonly #backendFactory: (port: WebSerialPort) => SerialBackend;
  readonly #onLog?: (line: string) => void;
  readonly #maxRecentLines: number;

  #vm: KernelHandle | null = null;
  #connectedPort: WebSerialPort | null = null;
  #attachedSlot: number | null = null;
  #boardInfo: ConnectedBoardInfo | null = null;
  #monitorProc: Subprocess | null = null;
  #monitorActive = false;
  #monitorBaudRate = 115200;
  #unsubWanted: (() => void) | null = null;
  #unsubChange: (() => void) | null = null;
  #pendingWantedPrompt: Promise<void> | null = null;
  #recentLines: string[] = [];
  #partialLine = "";

  readonly #boardListeners = new Set<(board: ConnectedBoardInfo | null) => void>();
  readonly #monitorStateListeners = new Set<(active: boolean) => void>();
  readonly #monitorDataListeners = new Set<(text: string) => void>();

  constructor(opts: DevicePortManagerOptions = {}) {
    this.#serialProvider = opts.serialProvider ?? (() => webSerial());
    this.#backendFactory = opts.backendFactory ?? ((port) => webSerialBackend(port));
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
    if (!serial) return;

    this.#unsubChange = serial.onChange((state) => {
      if (this.#attachedSlot !== null && state.slot === this.#attachedSlot && !state.attached) {
        this.#boardInfo = null;
        this.#attachedSlot = null;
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

    if (this.#connectedPort) {
      this.#attachBackendToKernel(this.#backendFactory(this.#connectedPort), this.#connectedPort.getInfo());
    }
  }

  unbindKernel(): void {
    this.#unsubWanted?.();
    this.#unsubWanted = null;
    this.#unsubChange?.();
    this.#unsubChange = null;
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
    this.#connectedPort = null;
    return this.#attachBackendToKernel(backend, usbInfo);
  }

  #attachBackendToKernel(backend: SerialBackend, usbInfo: UsbPortInfo): ConnectedBoardInfo {
    const label = serialPortLabel(usbInfo);
    if (!this.#vm?.serial) {
      const board: ConnectedBoardInfo = { slot: 0, label, usbInfo };
      this.#boardInfo = board;
      this.#emitBoardChange();
      return board;
    }
    const slot = this.#vm.serial.attach(backend, 0);
    const board: ConnectedBoardInfo = { slot, label, usbInfo };
    this.#attachedSlot = slot;
    this.#boardInfo = board;
    this.#emitBoardChange();
    return board;
  }

  async disconnectPort(): Promise<void> {
    await this.stopMonitor();
    if (this.#vm?.serial && this.#attachedSlot !== null) {
      await this.#vm.serial.detach(this.#attachedSlot).catch(() => undefined);
    }
    this.#attachedSlot = null;
    this.#connectedPort = null;
    this.#boardInfo = null;
    this.#emitBoardChange();
  }

  async startMonitor(baudRate = this.#monitorBaudRate): Promise<void> {
    if (!this.#vm) {
      throw new Error("Linux VM is not running yet.");
    }
    if (!this.#boardInfo) {
      throw new Error("No board connected on Web Serial.");
    }
    if (this.#monitorActive) {
      if (baudRate === this.#monitorBaudRate) return;
      await this.stopMonitor();
    }

    this.#monitorBaudRate = baudRate;
    const dev = `/dev/ttyACM${this.#boardInfo.slot}`;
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
    const dev = `/dev/ttyACM${this.#boardInfo.slot}`;
    await this.#vm.exec("sh", ["-c", `cat > ${dev}`], { input: text });
  }

  async withExclusivePort<T>(fn: (portPath: string) => Promise<T>): Promise<T> {
    const wasMonitoring = this.#monitorActive;
    const savedBaud = this.#monitorBaudRate;
    const slot = this.#boardInfo?.slot ?? 0;
    const portPath = `/dev/ttyACM${slot}`;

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
