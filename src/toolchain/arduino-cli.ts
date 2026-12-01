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
    usbHints: [
      { vendorId: 0x0403, productId: 0x6001 },
      { vendorId: 0x0403, productId: 0x6015 },
    ],
  },
  {
    fqbn: "esp32:esp32:esp32",
    name: "ESP32 Dev Module",
    family: "esp32",
    defaultBaud: 115200,
    usbHints: [
      { vendorId: 0x10c4, productId: 0xea60 },
      { vendorId: 0x10c4, productId: 0xea70 },
      { vendorId: 0x10c4, productId: 0xea71 },
      { vendorId: 0x1a86, productId: 0x7523 },
      { vendorId: 0x1a86, productId: 0x7522 },
      { vendorId: 0x1a86, productId: 0x5523 },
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
  platformioFqbn?: string | null;
  savedFqbn?: string | null;
  usbInfo?: UsbPortInfo | null;
  defaultFqbn?: string;
}

export interface BoardResolution {
  fqbn: string;
  source: "sketch.yaml" | "platformio.ini" | "saved-preference" | "usb-hint" | "default";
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
  if (input.platformioFqbn && input.platformioFqbn.trim().length > 0) {
    return { fqbn: input.platformioFqbn.trim(), source: "platformio.ini" };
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

export interface PlatformIOCompileOptions {
  envName: string;
  projectDir: string;
  srcDir: string;
  includeDir: string;
  libDir: string;
  libExtraDirs?: readonly string[];
  buildFlags?: readonly string[];
  uploadSpeed?: number;
}

export interface CompileRequest {
  projectKey: string;
  sketchPath: string;
  fqbn: string;
  cpus?: number;
  verbose?: boolean;
  platformio?: PlatformIOCompileOptions;
  onLog?: (chunk: string) => void;
}

export interface UploadRequest {
  projectKey: string;
  sketchPath: string;
  fqbn: string;
  port?: string;
  platformio?: PlatformIOCompileOptions;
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

export interface CompilerProblemRemapOptions {
  stageDir?: string;
  projectDir?: string;
  srcDir?: string;
  includeDir?: string;
  libDir?: string;
  libExtraDirs?: readonly string[];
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

function normalizePosixPath(rawPath: string): string {
  const isAbs = rawPath.startsWith("/");
  const out: string[] = [];
  for (const seg of rawPath.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") {
        out.pop();
      } else if (!isAbs) {
        out.push("..");
      }
    } else {
      out.push(seg);
    }
  }
  if (isAbs) {
    return `/${out.join("/")}`;
  }
  return out.length > 0 ? out.join("/") : ".";
}

function resolveGuestRelativePath(guestProjectDir: string, relOrAbs: string): string {
  const cleaned = relOrAbs.trim().replace(/\\/g, "/");
  if (!cleaned) return guestProjectDir;
  if (cleaned.startsWith("/")) {
    return normalizePosixPath(cleaned);
  }
  const base = guestProjectDir === "/" ? "" : guestProjectDir.replace(/\/+$/, "");
  return normalizePosixPath(`${base}/${cleaned}`);
}

export function remapCompilerPath(rawFile: string, remap?: CompilerProblemRemapOptions): string {
  if (!rawFile) return "/";
  let file = /^[A-Za-z]:/.test(rawFile) ? rawFile : normalizePosixPath(rawFile);

  const projectPrefix =
    !remap?.projectDir || remap.projectDir === "/"
      ? ""
      : normalizePosixPath(
          remap.projectDir.startsWith("/workspace")
            ? remap.projectDir.replace(/^\/workspace(?=\/|$)/, "") || "/"
            : remap.projectDir,
        ).replace(/\/+$/, "");
  const effectiveProjectPrefix = projectPrefix === "/" ? "" : projectPrefix;
  const srcRel = (remap?.srcDir ?? "src").replace(/^\/+|\/+$/g, "") || "src";
  const libRel = (remap?.libDir ?? "lib").replace(/^\/+|\/+$/g, "") || "lib";
  const toProjectPath = (rel: string, subPath: string): string => {
    const base =
      rel === "."
        ? effectiveProjectPrefix || "/"
        : `${effectiveProjectPrefix}/${rel}`;
    const cleanSub = subPath.replace(/^\/+/, "");
    if (!cleanSub) return base || "/";
    return base === "/" ? `/${cleanSub}` : `${base}/${cleanSub}`;
  };

  let remapped = false;
  if (remap?.stageDir) {
    const stageDir = normalizePosixPath(remap.stageDir).replace(/\/+$/, "");
    const sketchSrcPrefix = `${stageDir}/sketch/src`;
    const sketchPrefix = `${stageDir}/sketch/`;
    const libsPrefix = `${stageDir}/libs/`;

    if (file === sketchSrcPrefix || file.startsWith(`${sketchSrcPrefix}/`)) {
      file = toProjectPath(srcRel, file.slice(sketchSrcPrefix.length));
      remapped = true;
    } else if (file.startsWith(sketchPrefix)) {
      const rest = file.slice(sketchPrefix.length);
      if (!rest.includes("/") && rest.toLowerCase().endsWith(".ino") && rest !== "sketch.ino") {
        file = toProjectPath(srcRel, rest);
        remapped = true;
      }
    } else if (file.startsWith(libsPrefix)) {
      const libMatch = /^(\d+)(?:\/(.*))?$/.exec(file.slice(libsPrefix.length));
      if (libMatch) {
        const idx = Number(libMatch[1]!);
        const rest = libMatch[2] ?? "";
        if (idx === 0) {
          file = toProjectPath(libRel, rest);
          remapped = true;
        } else {
          const extraDir = remap.libExtraDirs?.[idx - 1];
          if (extraDir) {
            const guestProjectRoot = effectiveProjectPrefix
              ? `/workspace${effectiveProjectPrefix}`
              : "/workspace";
            const resolvedExtra = resolveGuestRelativePath(guestProjectRoot, extraDir);
            file = rest ? `${resolvedExtra}/${rest}` : resolvedExtra;
            remapped = true;
          }
        }
      }
    }
  }

  if (!remapped) {
    const fallbackSrcMatch = /^\/tmp\/embed-ide-pio\/[^/]+\/sketch\/src(?:\/(.*))?$/.exec(file);
    if (fallbackSrcMatch) {
      file = toProjectPath(srcRel, fallbackSrcMatch[1] ?? "");
    } else {
      const fallbackInoMatch = /^\/tmp\/embed-ide-pio\/[^/]+\/sketch\/([^/]+\.ino)$/.exec(file);
      if (fallbackInoMatch?.[1] && fallbackInoMatch[1] !== "sketch.ino") {
        file = toProjectPath(srcRel, fallbackInoMatch[1]);
      } else {
        const fallbackLibMatch = /^\/tmp\/embed-ide-pio\/[^/]+\/libs\/0(?:\/(.*))?$/.exec(file);
        if (fallbackLibMatch) {
          file = toProjectPath(libRel, fallbackLibMatch[1] ?? "");
        }
      }
    }
  }

  file = file.replace(/^\/workspace(?=\/|$)/, "") || "/";
  if (!file.startsWith("/") && !/^[A-Za-z]:/.test(file)) {
    file = `/${file}`;
  }
  return file;
}

export function parseCompilerProblems(
  logText: string,
  remap?: CompilerProblemRemapOptions,
): CompilerProblem[] {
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

    const file = remapCompilerPath(rawFile, remap);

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

export function buildPathForProject(projectKey: string, fqbn: string, envName?: string): string {
  const base = `/var/cache/embed-ide/${sanitizeKey(projectKey)}-${sanitizeKey(fqbn)}`;
  return envName ? `${base}-${sanitizeKey(envName)}` : base;
}

export function stageDirForPlatformIO(projectKey: string, fqbn: string, envName: string): string {
  return `/tmp/embed-ide-pio/${sanitizeKey(projectKey)}-${sanitizeKey(fqbn)}-${sanitizeKey(envName)}`;
}

export function formatArduinoPropertyArg(token: string): string {
  if (token.length === 0) return '""';
  if (!/[\s"'\\]/.test(token)) return token;
  if (!token.includes("'")) return `'${token}'`;
  if (!token.includes('"')) return `"${token}"`;
  return token
    .split("'")
    .map((part) => `'${part}'`)
    .join(`"'"`);
}

interface CategorizedBuildFlags {
  cFlags: string[];
  cppFlags: string[];
  sFlags: string[];
  ldFlags: string[];
}

const CXX_ONLY_FLAG_RE =
  /^(?:-std=(?:c|gnu)\+\+|-f(?:no-)?rtti$|-f(?:no-)?exceptions$|-fno-threadsafe-statics$|-fpermissive$|-Woverloaded-virtual$|-Wno-reorder$)/;
const C_ONLY_FLAG_RE =
  /^(?:-std=(?:c|gnu)(?:89|90|99|11|17|18|23|2x)$|-Wstrict-prototypes$|-Wmissing-prototypes$)/;

function categorizePlatformIOBuildFlags(
  flags: readonly string[],
  guestProjectDir: string,
): CategorizedBuildFlags {
  const cFlags: string[] = [];
  const cppFlags: string[] = [];
  const sFlags: string[] = [];
  const ldFlags: string[] = [];

  for (let i = 0; i < flags.length; i += 1) {
    const flag = flags[i]!;
    const next = flags[i + 1];

    if (flag === "-I" && next !== undefined) {
      i += 1;
      const inc = `-I${resolveGuestRelativePath(guestProjectDir, next)}`;
      cFlags.push(inc);
      cppFlags.push(inc);
      sFlags.push(inc);
      continue;
    }
    if (flag.startsWith("-I") && flag.length > 2) {
      const inc = `-I${resolveGuestRelativePath(guestProjectDir, flag.slice(2))}`;
      cFlags.push(inc);
      cppFlags.push(inc);
      sFlags.push(inc);
      continue;
    }

    if (flag === "-isystem" && next !== undefined) {
      i += 1;
      const resolved = resolveGuestRelativePath(guestProjectDir, next);
      cFlags.push("-isystem", resolved);
      cppFlags.push("-isystem", resolved);
      continue;
    }
    if (flag.startsWith("-isystem") && flag.length > 8) {
      const resolved = resolveGuestRelativePath(guestProjectDir, flag.slice(8));
      cFlags.push("-isystem", resolved);
      cppFlags.push("-isystem", resolved);
      continue;
    }

    if (flag === "-include" && next !== undefined) {
      i += 1;
      const resolved = resolveGuestRelativePath(guestProjectDir, next);
      cFlags.push("-include", resolved);
      cppFlags.push("-include", resolved);
      continue;
    }
    if (flag.startsWith("-include") && flag.length > 8) {
      const resolved = resolveGuestRelativePath(guestProjectDir, flag.slice(8));
      cFlags.push("-include", resolved);
      cppFlags.push("-include", resolved);
      continue;
    }

    if ((flag === "-D" || flag === "-U") && next !== undefined) {
      i += 1;
      const combined = `${flag}${next}`;
      cFlags.push(combined);
      cppFlags.push(combined);
      sFlags.push(combined);
      continue;
    }
    if (flag.startsWith("-D") || flag.startsWith("-U")) {
      cFlags.push(flag);
      cppFlags.push(flag);
      sFlags.push(flag);
      continue;
    }

    if (flag.startsWith("-Wl,") || flag.startsWith("-Map=") || flag === "-nostdlib" || flag.startsWith("-specs=")) {
      ldFlags.push(flag);
      continue;
    }
    if (flag === "-L" && next !== undefined) {
      i += 1;
      ldFlags.push(`-L${resolveGuestRelativePath(guestProjectDir, next)}`);
      continue;
    }
    if (flag.startsWith("-L") && flag.length > 2) {
      ldFlags.push(`-L${resolveGuestRelativePath(guestProjectDir, flag.slice(2))}`);
      continue;
    }
    if (flag === "-T" && next !== undefined) {
      i += 1;
      ldFlags.push("-T", resolveGuestRelativePath(guestProjectDir, next));
      continue;
    }
    if (flag.startsWith("-T") && flag.length > 2) {
      ldFlags.push(`-T${resolveGuestRelativePath(guestProjectDir, flag.slice(2))}`);
      continue;
    }
    if (flag === "-l" && next !== undefined) {
      i += 1;
      ldFlags.push(`-l${next}`);
      continue;
    }
    if (flag.startsWith("-l") && flag.length > 2) {
      ldFlags.push(flag);
      continue;
    }
    if (flag === "-u" && next !== undefined) {
      i += 1;
      ldFlags.push("-u", next);
      continue;
    }
    if (flag.startsWith("-u") && flag.length > 2) {
      ldFlags.push(flag);
      continue;
    }

    if (CXX_ONLY_FLAG_RE.test(flag)) {
      cppFlags.push(flag);
      continue;
    }
    if (C_ONLY_FLAG_RE.test(flag)) {
      cFlags.push(flag);
      continue;
    }

    cFlags.push(flag);
    cppFlags.push(flag);
  }

  return { cFlags, cppFlags, sFlags, ldFlags };
}

function buildCoreSeedSnippet(fqbn: string, buildPath: string): string {
  const cacheSlug = sanitizeKey(fqbn);
  return `mkdir -p ${shellQuote(buildPath)}
if [ ! -f ${shellQuote(`${buildPath}/core/core.a`)} ] && [ -d ${shellQuote(`/opt/toolchains/core-cache/${cacheSlug}/core`)} ]; then
  echo "[embed-ide] Seeding pre-compiled core cache for ${fqbn}..."
  cp -r ${shellQuote(`/opt/toolchains/core-cache/${cacheSlug}/core`)} ${shellQuote(`${buildPath}/core`)}
  find ${shellQuote(`${buildPath}/core`)} -exec touch {} +
fi`;
}

function buildPlatformIOCompileScript(
  req: CompileRequest,
  buildPath: string,
  pio: PlatformIOCompileOptions,
): string {
  const jobs = Math.max(1, req.cpus ?? 1);
  const verboseFlag = req.verbose ? " -v" : "";
  const guestProjectDir = resolveGuestSketchPath(pio.projectDir);
  const guestSrcDir = resolveGuestRelativePath(guestProjectDir, pio.srcDir);
  const guestIncludeDir = resolveGuestRelativePath(guestProjectDir, pio.includeDir);
  const guestLibDir = resolveGuestRelativePath(guestProjectDir, pio.libDir);
  const guestExtraLibDirs = (pio.libExtraDirs ?? []).map((dir) =>
    resolveGuestRelativePath(guestProjectDir, dir),
  );
  const stageRoot = stageDirForPlatformIO(req.projectKey, req.fqbn, pio.envName);

  const categorized = categorizePlatformIOBuildFlags(pio.buildFlags ?? [], guestProjectDir);
  const cUserFlags = categorized.cFlags.map(formatArduinoPropertyArg).join(" ");
  const cppUserFlags = categorized.cppFlags.map(formatArduinoPropertyArg).join(" ");
  const sUserFlags = categorized.sFlags.map(formatArduinoPropertyArg).join(" ");
  const ldUserFlags = categorized.ldFlags.map(formatArduinoPropertyArg).join(" ");

  const stagedRootsSeen = new Set<string>([guestLibDir]);
  const extraLibStageLines: string[] = [];
  guestExtraLibDirs.forEach((dir, idx) => {
    if (stagedRootsSeen.has(dir)) return;
    stagedRootsSeen.add(dir);
    extraLibStageLines.push(`stage_pio_lib_root ${shellQuote(dir)} "$STAGE_LIBS/${idx + 1}"`);
  });
  if (!stagedRootsSeen.has("/workspace/libraries")) {
    extraLibStageLines.push(
      `stage_pio_lib_root /workspace/libraries "$STAGE_LIBS/${guestExtraLibDirs.length + 1}"`,
    );
  }

  return `
set -eu
${TOOLCHAIN_ENV}
${TOOLCHAIN_DATA_SHIM}
${buildCoreSeedSnippet(req.fqbn, buildPath)}
PIO_SRC_DIR=${shellQuote(guestSrcDir)}
PIO_INCLUDE_DIR=${shellQuote(guestIncludeDir)}
PIO_LIB_DIR=${shellQuote(guestLibDir)}
if [ ! -d "$PIO_SRC_DIR" ]; then
  echo "[embed-ide] PlatformIO src_dir not found: $PIO_SRC_DIR" >&2
  exit 1
fi
STAGE_ROOT=${shellQuote(stageRoot)}
STAGE_SKETCH="$STAGE_ROOT/sketch"
STAGE_LIBS="$STAGE_ROOT/libs"
rm -rf "$STAGE_ROOT"
mkdir -p "$STAGE_SKETCH" "$STAGE_LIBS"
has_ino=0
for f in "$PIO_SRC_DIR"/*.ino; do
  [ -e "$f" ] || continue
  has_ino=1
  break
done
if [ "$has_ino" = "1" ]; then
  if [ ! -e "$PIO_SRC_DIR/sketch.ino" ]; then
    : > "$STAGE_SKETCH/sketch.ino"
  fi
  for item in "$PIO_SRC_DIR"/*; do
    [ -e "$item" ] || continue
    base="$(basename "$item")"
    case "$base" in
      *.ino) ln -sfn "$item" "$STAGE_SKETCH/$base" ;;
      *)
        mkdir -p "$STAGE_SKETCH/src"
        ln -sfn "$item" "$STAGE_SKETCH/src/$base"
        ;;
    esac
  done
else
  : > "$STAGE_SKETCH/sketch.ino"
  ln -sfn "$PIO_SRC_DIR" "$STAGE_SKETCH/src"
fi
LIB_ARGS=()
EXTRA_LIB_INCLUDES=""
stage_pio_lib_root() {
  local root_dir="$1"
  local bucket_dir="$2"
  [ -d "$root_dir" ] || return 0
  mkdir -p "$bucket_dir"
  local added=0
  for lib_entry in "$root_dir"/*; do
    [ -d "$lib_entry" ] || continue
    local lib_name
    lib_name="$(basename "$lib_entry")"
    case "$lib_name" in .*) continue ;; esac
    if [ -d "$lib_entry/src" ] && [ ! -f "$lib_entry/library.properties" ]; then
      mkdir -p "$bucket_dir/$lib_name"
      for item in "$lib_entry"/*; do
        [ -e "$item" ] || continue
        ln -sfn "$item" "$bucket_dir/$lib_name/$(basename "$item")"
      done
      if [ -d "$lib_entry/include" ]; then
        rm -f "$bucket_dir/$lib_name/src"
        mkdir -p "$bucket_dir/$lib_name/src"
        for src_item in "$lib_entry/src"/*; do
          [ -e "$src_item" ] || continue
          ln -sfn "$src_item" "$bucket_dir/$lib_name/src/$(basename "$src_item")"
        done
        for inc_item in "$lib_entry/include"/*; do
          [ -e "$inc_item" ] || continue
          inc_base="$(basename "$inc_item")"
          if [ ! -e "$bucket_dir/$lib_name/src/$inc_base" ]; then
            ln -sfn "$inc_item" "$bucket_dir/$lib_name/src/$inc_base"
          fi
        done
      fi
      printf 'name=%s\\nversion=0.0.0\\nauthor=local\\nmaintainer=local\\nsentence=Local PlatformIO library\\nparagraph=\\ncategory=Uncategorized\\nurl=\\narchitectures=*\\n' "$lib_name" > "$bucket_dir/$lib_name/library.properties"
    else
      ln -sfn "$lib_entry" "$bucket_dir/$lib_name"
    fi
    if [ ! -d "$lib_entry/src" ] && [ -d "$lib_entry/include" ]; then
      inc_raw="-I$lib_entry/include"
      EXTRA_LIB_INCLUDES="$EXTRA_LIB_INCLUDES '${"${inc_raw//\"'\"/\"'\\\\''\"}"}'"
    fi
    added=1
  done
  if [ "$added" = "1" ]; then
    LIB_ARGS+=(--libraries "$bucket_dir")
  fi
}
stage_pio_lib_root "$PIO_LIB_DIR" "$STAGE_LIBS/0"
${extraLibStageLines.join("\n")}
INC_FLAGS=${shellQuote(formatArduinoPropertyArg(`-I${guestSrcDir}`))}
if [ -d "$PIO_INCLUDE_DIR" ]; then
  INC_FLAGS="$INC_FLAGS "${shellQuote(formatArduinoPropertyArg(`-I${guestIncludeDir}`))}
fi
BASE_INCLUDES="${"${INC_FLAGS}${EXTRA_LIB_INCLUDES}"}"
CPP_USER_FLAGS=${shellQuote(cppUserFlags)}
C_USER_FLAGS=${shellQuote(cUserFlags)}
S_USER_FLAGS=${shellQuote(sUserFlags)}
LD_USER_FLAGS=${shellQuote(ldUserFlags)}
PROP_ARGS=()
PROP_ARGS+=(--build-property "compiler.cpp.extra_flags=${"${BASE_INCLUDES}${CPP_USER_FLAGS:+ $CPP_USER_FLAGS}"}")
PROP_ARGS+=(--build-property "compiler.c.extra_flags=${"${BASE_INCLUDES}${C_USER_FLAGS:+ $C_USER_FLAGS}"}")
if [ -n "$S_USER_FLAGS" ]; then
  PROP_ARGS+=(--build-property "compiler.S.extra_flags=${"${BASE_INCLUDES} $S_USER_FLAGS"}")
fi
if [ -n "$LD_USER_FLAGS" ]; then
  PROP_ARGS+=(--build-property "compiler.c.elf.extra_flags=$LD_USER_FLAGS")
fi
/opt/toolchains/bin/arduino-cli compile${verboseFlag} -j ${jobs} --fqbn ${shellQuote(req.fqbn)} --build-path ${shellQuote(buildPath)} ${"${LIB_ARGS[@]+\"${LIB_ARGS[@]}\"}"} ${"${PROP_ARGS[@]+\"${PROP_ARGS[@]}\"}"} "$STAGE_SKETCH"
`;
}

export function buildCompileScript(req: CompileRequest, buildPath: string): string {
  if (req.platformio) {
    return buildPlatformIOCompileScript(req, buildPath, req.platformio);
  }
  const jobs = Math.max(1, req.cpus ?? 1);
  const verboseFlag = req.verbose ? " -v" : "";
  const guestSketch = resolveGuestSketchPath(req.sketchPath);

  return `
set -eu
${TOOLCHAIN_ENV}
${TOOLCHAIN_DATA_SHIM}
${buildCoreSeedSnippet(req.fqbn, buildPath)}
LIB_FLAG=""
if [ -d /workspace/libraries ]; then
  LIB_FLAG="--libraries /workspace/libraries"
fi
/opt/toolchains/bin/arduino-cli compile${verboseFlag} -j ${jobs} --fqbn ${shellQuote(req.fqbn)} --build-path ${shellQuote(buildPath)} $LIB_FLAG ${shellQuote(guestSketch)}
`;
}

export function buildUploadScript(req: UploadRequest, buildPath: string): string {
  const port = req.port ?? "/dev/ttyACM0";
  if (req.platformio) {
    const stageSketch = `${stageDirForPlatformIO(req.projectKey, req.fqbn, req.platformio.envName)}/sketch`;
    const speedFlag =
      req.platformio.uploadSpeed && Number.isFinite(req.platformio.uploadSpeed) && req.platformio.uploadSpeed > 0
        ? ` --upload-property ${shellQuote(`upload.speed=${Math.floor(req.platformio.uploadSpeed)}`)}`
        : "";
    return `
set -eu
${TOOLCHAIN_ENV}
${TOOLCHAIN_DATA_SHIM}
mkdir -p ${shellQuote(stageSketch)}
[ -e ${shellQuote(`${stageSketch}/sketch.ino`)} ] || : > ${shellQuote(`${stageSketch}/sketch.ino`)}
/opt/toolchains/bin/arduino-cli upload --fqbn ${shellQuote(req.fqbn)} -p ${shellQuote(port)} --input-dir ${shellQuote(buildPath)}${speedFlag} ${shellQuote(stageSketch)}
`;
  }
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

  buildPathFor(projectKey: string, fqbn: string, envName?: string): string {
    return buildPathForProject(projectKey, fqbn, envName);
  }

  async compile(vm: KernelHandle, req: CompileRequest): Promise<CommandOutcome> {
    const start = performance.now();
    const buildPath = this.buildPathFor(req.projectKey, req.fqbn, req.platformio?.envName);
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
    const buildPath = this.buildPathFor(req.projectKey, req.fqbn, req.platformio?.envName);
    const script = buildUploadScript(req, buildPath);

    const exitCode = await runStreamingBash(vm, script, req.onLog);
    return {
      exitCode,
      durationMs: Math.round(performance.now() - start),
      buildPath,
    };
  }
}
