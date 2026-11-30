import type { KernelHandle } from "unkernel/web";

export interface BoardPreset {
  fqbn: string;
  name: string;
  family: "avr" | "esp32";
  defaultBaud: number;
  usbHints: ReadonlyArray<{ vendorId: number; productId?: number }>;
}

export const BOARD_PRESETS: readonly BoardPreset[] = [
  {
    fqbn: "arduino:avr:uno",
    name: "Arduino Uno",
    family: "avr",
    defaultBaud: 115200,
    usbHints: [
      { vendorId: 0x2341, productId: 0x0043 },
      { vendorId: 0x2341, productId: 0x0001 },
      { vendorId: 0x2a03, productId: 0x0043 },
    ],
  },
  {
    fqbn: "arduino:avr:nano",
    name: "Arduino Nano (ATmega328P)",
    family: "avr",
    defaultBaud: 115200,
    usbHints: [{ vendorId: 0x0403, productId: 0x6001 }],
  },
  {
    fqbn: "esp32:esp32:esp32",
    name: "ESP32 Dev Module",
    family: "esp32",
    defaultBaud: 115200,
    usbHints: [
      { vendorId: 0x10c4, productId: 0xea60 },
      { vendorId: 0x1a86, productId: 0x7523 },
      { vendorId: 0x1a86, productId: 0x55d4 },
    ],
  },
  {
    fqbn: "esp32:esp32:esp32s3",
    name: "ESP32-S3 Dev Module",
    family: "esp32",
    defaultBaud: 115200,
    usbHints: [{ vendorId: 0x303a, productId: 0x1001 }],
  },
  {
    fqbn: "esp32:esp32:esp32c3",
    name: "ESP32-C3 Dev Module",
    family: "esp32",
    defaultBaud: 115200,
    usbHints: [{ vendorId: 0x303a }],
  },
];

export interface UsbPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
}

export interface ResolveBoardFqbnInput {
  sketchYamlText?: string | null;
  savedFqbn?: string | null;
  usbInfo?: UsbPortInfo | null;
  defaultFqbn?: string;
}

export interface BoardResolution {
  fqbn: string;
  source: "sketch.yaml" | "saved-preference" | "usb-hint" | "default";
}

export function parseSketchYamlFqbn(yamlText: string): string | null {
  for (const rawLine of yamlText.split(/\r?\n/)) {
    const stripped = rawLine.replace(/#.*$/, "").trim();
    const match = /^default_fqbn\s*:\s*["']?([a-zA-Z0-9_.-]+:[a-zA-Z0-9_.-]+:[a-zA-Z0-9_.-]+(?::[^\s"']+)?)["']?\s*$/.exec(
      stripped,
    );
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

export function formatSketchYaml(fqbn: string): string {
  const preset = BOARD_PRESETS.find((b) => b.fqbn === fqbn);
  const profileName = preset?.family === "esp32" ? "esp32_default" : "avr_default";
  return [
    `default_fqbn: ${fqbn}`,
    `default_profile: ${profileName}`,
    "",
    "profiles:",
    `  ${profileName}:`,
    `    fqbn: ${fqbn}`,
    "",
  ].join("\n");
}

export function inferBoardFromUsbInfo(info: UsbPortInfo | null | undefined): string | null {
  if (!info || info.usbVendorId === undefined) return null;
  for (const preset of BOARD_PRESETS) {
    for (const hint of preset.usbHints) {
      if (hint.vendorId === info.usbVendorId && hint.productId === info.usbProductId) {
        return preset.fqbn;
      }
    }
  }
  for (const preset of BOARD_PRESETS) {
    for (const hint of preset.usbHints) {
      if (hint.vendorId === info.usbVendorId && hint.productId === undefined) {
        return preset.fqbn;
      }
    }
  }
  if (info.usbVendorId === 0x2341 || info.usbVendorId === 0x2a03) {
    return "arduino:avr:uno";
  }
  if (info.usbVendorId === 0x303a) {
    return "esp32:esp32:esp32s3";
  }
  return null;
}

export function resolveBoardFqbn(input: ResolveBoardFqbnInput): BoardResolution {
  if (input.sketchYamlText) {
    const yamlFqbn = parseSketchYamlFqbn(input.sketchYamlText);
    if (yamlFqbn) {
      return { fqbn: yamlFqbn, source: "sketch.yaml" };
    }
  }
  if (input.savedFqbn && input.savedFqbn.trim().length > 0) {
    return { fqbn: input.savedFqbn.trim(), source: "saved-preference" };
  }
  const usbFqbn = inferBoardFromUsbInfo(input.usbInfo);
  if (usbFqbn) {
    return { fqbn: usbFqbn, source: "usb-hint" };
  }
  return {
    fqbn: input.defaultFqbn ?? BOARD_PRESETS[0]!.fqbn,
    source: "default",
  };
}

export interface CompileRequest {
  projectKey: string;
  sketchPath: string;
  fqbn: string;
  cpus?: number;
  verbose?: boolean;
  onLog?: (chunk: string) => void;
}

export interface UploadRequest {
  projectKey: string;
  sketchPath: string;
  fqbn: string;
  port?: string;
  onLog?: (chunk: string) => void;
}

export interface CommandOutcome {
  exitCode: number;
  durationMs: number;
  buildPath: string;
}

export interface BuildMemoryUsage {
  flashUsedBytes: number;
  flashMaxBytes: number;
  flashPercent: number;
  ramUsedBytes?: number;
  ramMaxBytes?: number;
  ramPercent?: number;
}

export interface CompilerProblem {
  file: string;
  line: number;
  column?: number;
  severity: "error" | "warning";
  message: string;
}

export function parseArduinoMemoryUsage(logText: string): BuildMemoryUsage | null {
  if (!logText) return null;
  const flashRe =
    /Sketch uses ([\d,]+) bytes \((\d+)%\) of program storage space\. Maximum is ([\d,]+) bytes\./g;
  const ramRe =
    /Global variables use ([\d,]+) bytes \((\d+)%\) of dynamic memory.*?Maximum is ([\d,]+) bytes\./g;

  const toInt = (s: string) => Number(s.replace(/,/g, ""));

  let lastFlash: RegExpExecArray | null = null;
  for (const m of logText.matchAll(flashRe)) {
    lastFlash = m;
  }
  if (!lastFlash) return null;

  let lastRam: RegExpExecArray | null = null;
  for (const m of logText.matchAll(ramRe)) {
    lastRam = m;
  }

  return {
    flashUsedBytes: toInt(lastFlash[1]!),
    flashPercent: Number(lastFlash[2]!),
    flashMaxBytes: toInt(lastFlash[3]!),
    ...(lastRam
      ? {
          ramUsedBytes: toInt(lastRam[1]!),
          ramPercent: Number(lastRam[2]!),
          ramMaxBytes: toInt(lastRam[3]!),
        }
      : {}),
  };
}

export function parseCompilerProblems(logText: string): CompilerProblem[] {
  if (!logText) return [];
  const problems: CompilerProblem[] = [];
  const seen = new Set<string>();
  const lineRe = /^([^:\r\n]+):(\d+):(?:(\d+):)?\s*(fatal error|error|warning):\s*(.+)$/;

  for (const rawLine of logText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const match = lineRe.exec(trimmed);
    if (!match) continue;
    const rawFile = match[1]!;
    const line = Number(match[2]!);
    const column = match[3] ? Number(match[3]) : undefined;
    const severity: "error" | "warning" = match[4] === "warning" ? "warning" : "error";
    const message = match[5]!.trim();

    let file = rawFile.replace(/^\/workspace(?=\/|$)/, "") || "/";
    if (!file.startsWith("/") && !/^[A-Za-z]:/.test(file)) {
      file = `/${file}`;
    }

    const key = `${file}:${line}:${column ?? 0}:${severity}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);

    problems.push({
      file,
      line,
      column,
      severity,
      message,
    });
  }

  return problems;
}

export interface ToolchainAdapter {
  readonly id: string;
  listBoardPresets(): readonly BoardPreset[];
  compile(vm: KernelHandle, req: CompileRequest): Promise<CommandOutcome>;
  upload(vm: KernelHandle, req: UploadRequest): Promise<CommandOutcome>;
}

function sanitizeKey(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

async function runStreamingBash(
  vm: KernelHandle,
  script: string,
  onLog?: (chunk: string) => void,
): Promise<number> {
  const proc = await vm.spawn("bash", ["-lc", script], { pty: false });
  const decOut = new TextDecoder();
  const decErr = new TextDecoder();

  const drain = async (stream: ReadableStream<Uint8Array>, decoder: TextDecoder) => {
    const reader = stream.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        if (text && onLog) onLog(text);
      }
      const tail = decoder.decode();
      if (tail && onLog) onLog(tail);
    } finally {
      reader.releaseLock();
    }
  };

  const [end] = await Promise.all([
    proc.ended,
    drain(proc.stdout, decOut),
    drain(proc.stderr, decErr),
  ]);

  if (end.type === "exit") return end.code;
  return 1;
}

const TOOLCHAIN_ENV = [
  'export PATH="/opt/toolchains/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"',
  "export ARDUINO_DIRECTORIES_DATA=/tmp/arduino-data",
  "export ARDUINO_DIRECTORIES_USER=/tmp/arduino-user",
  "export ARDUINO_DIRECTORIES_DOWNLOADS=/tmp/arduino-dl",
  "export ARDUINO_UPDATER_ENABLE_NOTIFICATION=false",
  "export ARDUINO_METRICS_ENABLED=false",
].join("\n");

const TOOLCHAIN_DATA_SHIM = [
  "mkdir -p /tmp/arduino-data /tmp/arduino-user /tmp/arduino-dl",
  "for f in /opt/toolchains/arduino15/*; do",
  '  [ -e "$f" ] || continue',
  '  ln -sfn "$f" "/tmp/arduino-data/$(basename "$f")"',
  "done",
  "if [ ! -e /tmp/arduino-data/library_index.json ]; then",
  '  printf \'{"libraries":[]}\\n\' > /tmp/arduino-data/library_index.json',
  "fi",
].join("\n");

function resolveGuestSketchPath(sketchPath: string): string {
  return sketchPath.startsWith("/workspace")
    ? sketchPath
    : sketchPath === "/"
      ? "/workspace"
      : `/workspace/${sketchPath.replace(/^\/+/, "")}`;
}

export function buildPathForProject(projectKey: string, fqbn: string): string {
  return `/var/cache/embed-ide/${sanitizeKey(projectKey)}-${sanitizeKey(fqbn)}`;
}

export function buildCompileScript(req: CompileRequest, buildPath: string): string {
  const cacheSlug = sanitizeKey(req.fqbn);
  const jobs = Math.max(1, req.cpus ?? 1);
  const verboseFlag = req.verbose ? " -v" : "";
  const guestSketch = resolveGuestSketchPath(req.sketchPath);

  return `
set -eu
${TOOLCHAIN_ENV}
${TOOLCHAIN_DATA_SHIM}
mkdir -p ${shellQuote(buildPath)}
if [ ! -f ${shellQuote(`${buildPath}/core/core.a`)} ] && [ -d ${shellQuote(`/opt/toolchains/core-cache/${cacheSlug}/core`)} ]; then
  echo "[embed-ide] Seeding pre-compiled core cache for ${req.fqbn}..."
  cp -r ${shellQuote(`/opt/toolchains/core-cache/${cacheSlug}/core`)} ${shellQuote(`${buildPath}/core`)}
  find ${shellQuote(`${buildPath}/core`)} -exec touch {} +
fi
LIB_FLAG=""
if [ -d /workspace/libraries ]; then
  LIB_FLAG="--libraries /workspace/libraries"
fi
/opt/toolchains/bin/arduino-cli compile${verboseFlag} -j ${jobs} --fqbn ${shellQuote(req.fqbn)} --build-path ${shellQuote(buildPath)} $LIB_FLAG ${shellQuote(guestSketch)}
`;
}

export function buildUploadScript(req: UploadRequest, buildPath: string): string {
  const port = req.port ?? "/dev/ttyACM0";
  const guestSketch = resolveGuestSketchPath(req.sketchPath);

  return `
set -eu
${TOOLCHAIN_ENV}
${TOOLCHAIN_DATA_SHIM}
/opt/toolchains/bin/arduino-cli upload --fqbn ${shellQuote(req.fqbn)} -p ${shellQuote(port)} --input-dir ${shellQuote(buildPath)} ${shellQuote(guestSketch)}
`;
}

export class ArduinoCliAdapter implements ToolchainAdapter {
  readonly id = "arduino-cli";

  listBoardPresets(): readonly BoardPreset[] {
    return BOARD_PRESETS;
  }

  buildPathFor(projectKey: string, fqbn: string): string {
    return buildPathForProject(projectKey, fqbn);
  }

  async compile(vm: KernelHandle, req: CompileRequest): Promise<CommandOutcome> {
    const start = performance.now();
    const buildPath = this.buildPathFor(req.projectKey, req.fqbn);
    const script = buildCompileScript(req, buildPath);

    const exitCode = await runStreamingBash(vm, script, req.onLog);
    return {
      exitCode,
      durationMs: Math.round(performance.now() - start),
      buildPath,
    };
  }

  async upload(vm: KernelHandle, req: UploadRequest): Promise<CommandOutcome> {
    const start = performance.now();
    const buildPath = this.buildPathFor(req.projectKey, req.fqbn);
    const script = buildUploadScript(req, buildPath);

    const exitCode = await runStreamingBash(vm, script, req.onLog);
    return {
      exitCode,
      durationMs: Math.round(performance.now() - start),
      buildPath,
    };
  }
}
