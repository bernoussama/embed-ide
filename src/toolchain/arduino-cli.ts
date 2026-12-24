import { workspacePath, toGuestPath } from "../fs/guest-path.ts";
import type { KernelHandle } from "unkernel/web";
import { bindBuildAbort } from "../kernel/build-abort.ts";
import { BUILD_CACHE_DIR, boardCacheDir } from "./build-cache.ts";
import {
  ESP32_LINK_PROPERTY,
  ESP32_LINKER_SCRIPT_DIR,
  installEsp32LinkerScript,
} from "./esp32-linker-script.ts";
import type { PlatformIOLocalLibDep } from "./platformio.ts";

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
    const match =
      /^default_fqbn\s*:\s*["']?([a-zA-Z0-9_.-]+:[a-zA-Z0-9_.-]+:[a-zA-Z0-9_.-]+(?::[^\s"']+)?)["']?\s*$/.exec(
        stripped,
      );
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

export function formatSketchYaml(fqbn: string): string {
  return `default_fqbn: ${fqbn}\n`;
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
  libdepsDir?: string;
  libExtraDirs?: readonly string[];
  localLibDeps?: readonly PlatformIOLocalLibDep[];
  cachedLibDirs?: readonly string[];
  buildFlags?: readonly string[];
  buildSrcFilter?: readonly string[];
  libIgnore?: readonly string[];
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
  signal?: AbortSignal;
}

export interface UploadRequest {
  projectKey: string;
  sketchPath: string;
  fqbn: string;
  port?: string;
  platformio?: PlatformIOCompileOptions;
  onLog?: (chunk: string) => void;
  signal?: AbortSignal;
}

export interface CommandOutcome {
  exitCode: number;
  durationMs: number;
  buildPath: string;
  simulationHex?: string;
  stagedFileMap?: Record<string, string>;
  hasRealSketchIno?: boolean;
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
  libdepsDir?: string;
  envName?: string;
  libExtraDirs?: readonly string[];
  localLibDeps?: readonly PlatformIOLocalLibDep[];
  hasRealSketchIno?: boolean;
  stagedFileMap?: Readonly<Record<string, string>>;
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

export function resolveWorkspaceGuestPath(
  guestProjectDir: string,
  relOrAbs: string,
): string | null {
  const cleaned = relOrAbs.trim().replace(/\\/g, "/");
  if (!cleaned || /^[A-Za-z]:/.test(cleaned) || cleaned === "~" || cleaned.startsWith("~/")) {
    return null;
  }

  let joined: string;
  if (cleaned === "/workspace" || cleaned.startsWith("/workspace/")) {
    joined = cleaned;
  } else if (cleaned.startsWith("/")) {
    return null;
  } else {
    const base =
      guestProjectDir === "/workspace" ? "/workspace" : guestProjectDir.replace(/\/+$/, "");
    joined = `${base}/${cleaned}`;
  }

  const normalized = normalizePosixPath(joined);
  if (normalized !== "/workspace" && !normalized.startsWith("/workspace/")) {
    return null;
  }
  return normalized;
}

export function remapCompilerPath(rawFile: string, remap?: CompilerProblemRemapOptions): string {
  if (!rawFile) return "/";
  let file = /^[A-Za-z]:/.test(rawFile) ? rawFile : normalizePosixPath(rawFile);

  if (remap?.stagedFileMap) {
    const exactMapped = remap.stagedFileMap[file];
    if (exactMapped) {
      return exactMapped;
    }
    let bestPrefix = "";
    let bestTarget = "";
    for (const [prefix, target] of Object.entries(remap.stagedFileMap)) {
      if (prefix.endsWith("/") && file.startsWith(prefix) && prefix.length > bestPrefix.length) {
        bestPrefix = prefix;
        bestTarget = target;
      }
    }
    if (bestPrefix) {
      return `${bestTarget}${file.slice(bestPrefix.length)}`;
    }
  }

  const projectPrefix =
    !remap?.projectDir || remap.projectDir === "/"
      ? ""
      : normalizePosixPath(remap.projectDir).replace(/\/+$/, "");
  const effectiveProjectPrefix = projectPrefix === "/" ? "" : projectPrefix;
  const srcRel = (remap?.srcDir ?? "src").replace(/^\/+|\/+$/g, "") || "src";
  const libRel = (remap?.libDir ?? "lib").replace(/^\/+|\/+$/g, "") || "lib";
  const libdepsRel =
    (remap?.libdepsDir ?? ".pio/libdeps").replace(/^\/+|\/+$/g, "") || ".pio/libdeps";
  const toProjectPath = (rel: string, subPath: string): string => {
    const base = rel === "." ? effectiveProjectPrefix || "/" : `${effectiveProjectPrefix}/${rel}`;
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
      if (
        !rest.includes("/") &&
        rest.toLowerCase().endsWith(".ino") &&
        rest !== "__embed_ide_pio_deps.ino" &&
        (rest !== "sketch.ino" || remap.hasRealSketchIno === true)
      ) {
        file = toProjectPath(srcRel, rest);
        remapped = true;
      }
    } else if (file.startsWith(libsPrefix)) {
      const restAfterLibs = file.slice(libsPrefix.length);
      const bucketMatch = /^([^/]+)(?:\/(.*))?$/.exec(restAfterLibs);
      if (bucketMatch) {
        const bucket = bucketMatch[1]!;
        const rest = bucketMatch[2] ?? "";
        const guestProjectRoot = effectiveProjectPrefix
          ? `/workspace${effectiveProjectPrefix}`
          : "/workspace";

        if (bucket === "lib" || bucket === "0") {
          file = toProjectPath(libRel, rest);
          remapped = true;
        } else if (bucket === "libdeps") {
          const libdepsPath = remap.envName ? `${libdepsRel}/${remap.envName}` : libdepsRel;
          file = toProjectPath(libdepsPath, rest);
          remapped = true;
        } else if (bucket === "workspace-libraries") {
          file = rest ? `/libraries/${rest}` : "/libraries";
          remapped = true;
        } else {
          const extraNameMatch = /^(?:extra-)?(\d+)$/.exec(bucket);
          if (extraNameMatch) {
            const idx = bucket.startsWith("extra-")
              ? Number(extraNameMatch[1]!)
              : Number(extraNameMatch[1]!) - 1;
            const extraDir = idx >= 0 ? remap.libExtraDirs?.[idx] : undefined;
            if (extraDir) {
              const resolvedExtra = resolveWorkspaceGuestPath(guestProjectRoot, extraDir);
              if (resolvedExtra) {
                const workspaceExtra = resolvedExtra.replace(/^\/workspace(?=\/|$)/, "") || "/";
                file = rest
                  ? `${workspaceExtra === "/" ? "" : workspaceExtra}/${rest}`
                  : workspaceExtra;
                remapped = true;
              }
            }
          }
        }
      }
    }
  }

  if (!remapped) {
    const fallbackSrcMatch = /^\/tmp\/embed-ide-pio\/[^/]+\/sketch\/src(?:\/(.*))?$/.exec(file);
    if (fallbackSrcMatch) {
      file = toProjectPath(srcRel, fallbackSrcMatch[1] ?? "");
      remapped = true;
    } else {
      const fallbackInoMatch = /^\/tmp\/embed-ide-pio\/[^/]+\/sketch\/([^/]+\.ino)$/.exec(file);
      if (
        fallbackInoMatch?.[1] &&
        (fallbackInoMatch[1] !== "sketch.ino" || remap?.hasRealSketchIno === true)
      ) {
        file = toProjectPath(srcRel, fallbackInoMatch[1]);
        remapped = true;
      } else {
        const fallbackLibMatch = /^\/tmp\/embed-ide-pio\/[^/]+\/libs\/(?:lib|0)(?:\/(.*))?$/.exec(
          file,
        );
        if (fallbackLibMatch) {
          file = toProjectPath(libRel, fallbackLibMatch[1] ?? "");
          remapped = true;
        }
      }
    }
  }

  if (!remapped) file = file.replace(/^\/workspace(?=\/|$)/, "") || "/";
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

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, "");
}

async function runStreamingBash(
  vm: KernelHandle,
  script: string,
  onLog?: (chunk: string) => void,
  signal?: AbortSignal,
): Promise<number> {
  signal?.throwIfAborted();
  const proc = await vm.spawn("bash", ["-lc", script], { pty: false, signal });
  const cleanup = bindBuildAbort(proc, signal);
  const decOut = new TextDecoder();
  const decErr = new TextDecoder();

  const drain = async (stream: ReadableStream<Uint8Array>, decoder: TextDecoder) => {
    const reader = stream.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = stripAnsi(decoder.decode(value, { stream: true }));
        if (text && onLog) onLog(text);
      }
      const tail = stripAnsi(decoder.decode());
      if (tail && onLog) onLog(tail);
    } finally {
      reader.releaseLock();
    }
  };

  let end: Awaited<typeof proc.ended>;
  try {
    [end] = await Promise.all([proc.ended, drain(proc.stdout, decOut), drain(proc.stderr, decErr)]);
  } finally {
    cleanup();
  }

  signal?.throwIfAborted();
  if (end.type === "exit") return end.code;
  return 1;
}

const TOOLCHAIN_ENV = [
  'export PATH="/opt/toolchains/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"',
  "export NO_COLOR=1",
  // glibc matches file names much faster in the C locale: 16% off an ESP32 link.
  "export LC_ALL=C",
  "export ARDUINO_DIRECTORIES_USER=/tmp/arduino-user",
  "export ARDUINO_DIRECTORIES_DOWNLOADS=/tmp/arduino-dl",
  "export ARDUINO_UPDATER_ENABLE_NOTIFICATION=false",
  "export ARDUINO_METRICS_ENABLED=false",
].join("\n");

/**
 * Builds a minimal offline ARDUINO_DIRECTORIES_DATA shim with only the packages
 * needed for `fqbn` and empty package/library JSON indexes. Skipping the 2.5 MB
 * package_index.json + package_esp32_index.json and unrelated platforms cuts
 * arduino-cli startup by ~3-4 s on every run.
 */
function buildDataDirShim(dataDir: string, packages: readonly string[] | "all"): string {
  const readyMarker = `${dataDir}/.embed-ide-ready`;
  const packageLinks =
    packages === "all"
      ? [
          "  for p in /opt/toolchains/arduino15/packages/*; do",
          '    [ -e "$p" ] || continue',
          `    ln -sfn "$p" "${dataDir}/packages/$(basename "$p")"`,
          "  done",
        ]
      : [
          `  for p in ${packages.join(" ")}; do`,
          '    [ -e "/opt/toolchains/arduino15/packages/$p" ] || continue',
          `    ln -sfn "/opt/toolchains/arduino15/packages/$p" "${dataDir}/packages/$p"`,
          "  done",
        ];

  return [
    `export ARDUINO_DIRECTORIES_DATA=${dataDir}`,
    `if [ ! -f ${readyMarker} ]; then`,
    `  mkdir -p ${dataDir}/packages /tmp/arduino-user /tmp/arduino-dl`,
    `  [ -e /opt/toolchains/arduino15/inventory.yaml ] && ln -sfn /opt/toolchains/arduino15/inventory.yaml ${dataDir}/inventory.yaml`,
    ...packageLinks,
    `  printf '{"libraries":[]}\\n' > ${dataDir}/library_index.json`,
    `  printf '{"packages":[]}\\n' > ${dataDir}/package_index.json`,
    `  : > ${readyMarker}`,
    "fi",
  ].join("\n");
}

/**
 * Shell that fills ESP32_PROPS with build-property overrides for ESP32 boards
 * (empty for others). It skips the merged 4 MB flash image (postobjcopy.3,
 * one esptool run of about 7 s in the VM): upload writes the bootloader,
 * partitions and app images separately and nothing else reads it.
 * merge-bin also rejects a bootloader that overlaps the partition table, so
 * it still runs when the sketch in shell variable `sketchVar` brings its own
 * bootloader.bin. The override is left out unless exactly one ESP32 core is
 * installed and its hook is merge-bin.
 */
export function esp32BuildPropsSnippet(fqbn: string, sketchVar: string): string {
  if (!fqbn.startsWith("esp32:esp32:")) return "ESP32_PROPS=()";
  const hook = String.raw`^recipe\.hooks\.objcopy\.postobjcopy\.3\.pattern`;
  return `ESP32_PROPS=()
ESP32_PLATFORMS=(/opt/toolchains/arduino15/packages/esp32/hardware/esp32/*/platform.txt)
if [ \${#ESP32_PLATFORMS[@]} -eq 1 ] && [ ! -f "\$${sketchVar}/bootloader.bin" ] &&
  grep -q '${hook}_args=.* merge-bin ' "\${ESP32_PLATFORMS[0]}" &&
  grep -q '${hook}=.*{recipe\\.hooks\\.objcopy\\.postobjcopy\\.3\\.pattern_args}' "\${ESP32_PLATFORMS[0]}"; then
  ESP32_PROPS=(--build-property "recipe.hooks.objcopy.postobjcopy.3.pattern=true")
fi`;
}

/** Environment and minimal data dir for arduino-cli runs that target `fqbn`. */
function toolchainSetup(fqbn: string): string {
  if (fqbn.startsWith("arduino:avr:")) {
    return `${TOOLCHAIN_ENV}\n${buildDataDirShim("/tmp/arduino-data-avr", ["arduino", "builtin"])}`;
  }
  if (fqbn.startsWith("esp32:esp32:")) {
    return `${TOOLCHAIN_ENV}\n${buildDataDirShim("/tmp/arduino-data-esp32", ["esp32", "builtin"])}`;
  }
  return `${TOOLCHAIN_ENV}\n${buildDataDirShim("/tmp/arduino-data", "all")}`;
}

/** AVR boards that skip `-flto` / `-fuse-linker-plugin` by default (with automatic LTO retry on flash overflow). */
export function isAvrNoLtoFqbn(fqbn: string): boolean {
  return /^arduino:avr:(?:uno|nano)(?::|$)/.test(fqbn);
}

/** Detects AVR flash-capacity overflow errors from avr-ld or arduino-cli size check. */
export function isAvrFlashOverflow(logText: string): boolean {
  return /Sketch too big|overflowed by|will not fit in region/i.test(logText);
}

const AVR_NO_LTO_LINK_FLAGS = "-Os -g -Wl,--gc-sections";

const AVR_NO_LTO_BUILD_PROPERTIES: readonly string[] = [
  "compiler.c.flags=-c -g -Os {compiler.warning_flags} -std=gnu11 -ffunction-sections -fdata-sections -MMD",
  "compiler.cpp.flags=-c -g -Os {compiler.warning_flags} -std=gnu++11 -fpermissive -fno-exceptions -ffunction-sections -fdata-sections -fno-threadsafe-statics -Wno-error=narrowing -MMD",
  "compiler.S.flags=-c -g -x assembler-with-cpp -MMD",
  `compiler.c.elf.flags={compiler.warning_flags} ${AVR_NO_LTO_LINK_FLAGS}`,
];

function buildAvrNoLtoPropertyArgs(): string {
  return AVR_NO_LTO_BUILD_PROPERTIES.map((prop) => `--build-property ${shellQuote(prop)}`).join(
    " ",
  );
}

function resolveGuestSketchPath(sketchPath: string): string {
  return toGuestPath(workspacePath(sketchPath));
}

function sketchKey(
  projectKey: string,
  fqbn: string,
  envName?: string,
  sketchPath?: string,
): string {
  if (sketchPath === undefined) return "";
  const bytes = new TextEncoder().encode(
    JSON.stringify([projectKey, fqbn, envName ?? null, resolveGuestSketchPath(sketchPath)]),
  );
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  return `-${(hash >>> 0).toString(16)}`;
}

export function buildPathForProject(
  projectKey: string,
  fqbn: string,
  envName?: string,
  sketchPath?: string,
): string {
  const base = `/var/cache/embed-ide/${sanitizeKey(projectKey)}-${sanitizeKey(fqbn)}`;
  return `${envName ? `${base}-${sanitizeKey(envName)}` : base}${sketchKey(projectKey, fqbn, envName, sketchPath)}`;
}

export function stageDirForPlatformIO(
  projectKey: string,
  fqbn: string,
  envName: string,
  sketchPath?: string,
): string {
  return `/tmp/embed-ide-pio/${sanitizeKey(projectKey)}-${sanitizeKey(fqbn)}-${sanitizeKey(envName)}${sketchKey(projectKey, fqbn, envName, sketchPath)}`;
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
  ldLibs: string[];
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
  const ldLibs: string[] = [];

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

    if (
      flag.startsWith("-Wl,") ||
      flag.startsWith("-Map=") ||
      flag === "-nostdlib" ||
      flag.startsWith("-specs=")
    ) {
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
      ldLibs.push(`-l${next}`);
      continue;
    }
    if (flag.startsWith("-l") && flag.length > 2) {
      ldLibs.push(flag);
      continue;
    }
    if (!flag.startsWith("-") && flag.endsWith(".a")) {
      ldLibs.push(resolveGuestRelativePath(guestProjectDir, flag));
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

  return { cFlags, cppFlags, sFlags, ldFlags, ldLibs };
}

/**
 * Copies a precompiled core into a fresh build path. The cache's depfiles name
 * the path it was built in, and arduino-cli recompiles any object whose depfile
 * names another path, so they are rewritten to this one.
 * core.a is touched last: arduino-cli rebuilds it when an object is newer.
 */
function buildCoreSeedSnippet(
  fqbn: string,
  buildPath: string,
  { disableLto = false, useBuildCache = true } = {},
): string {
  const cacheSlug = sanitizeKey(fqbn);
  const core = shellQuote(`${buildPath}/core`);
  const options = shellQuote(`${buildPath}/build.options.json`);
  // arduino-cli deletes a build made with other properties, core included, and
  // would then compile the core. Delete it here so that the core is seeded.
  const ownProperty = fqbn.startsWith("esp32:") ? ESP32_LINKER_SCRIPT_DIR : AVR_NO_LTO_LINK_FLAGS;
  const hasOwnProperty = fqbn.startsWith("esp32:") || disableLto;
  const candidates = [
    ...(disableLto
      ? [
          `/var/cache/embed-ide/core-cache-nolto/${cacheSlug}/core`,
          `/opt/toolchains/core-cache/${cacheSlug}/core-nolto`,
        ]
      : []),
    `/opt/toolchains/core-cache/${cacheSlug}/core`,
    ...(useBuildCache ? [`${BUILD_CACHE_DIR}/${cacheSlug}/core`] : []),
  ];
  const findSource = candidates
    .map(
      (dir) =>
        `  if [ -z "$CORE_SRC" ] && [ -f ${shellQuote(`${dir}/core.a`)} ]; then CORE_SRC=${shellQuote(dir)}; fi`,
    )
    .join("\n");

  return `if [ -f ${options} ] && ${hasOwnProperty ? "! " : ""}grep -qF -e ${shellQuote(ownProperty)} ${options}; then
  rm -rf ${shellQuote(buildPath)}
fi
mkdir -p ${shellQuote(buildPath)}
if [ ! -f ${shellQuote(`${buildPath}/core/core.a`)} ]; then
  CORE_SRC=""
${findSource}
  if [ -n "$CORE_SRC" ]; then
    printf '%s\\n' ${shellQuote(`[embed-ide] Seeding pre-compiled core cache for ${fqbn}...`)}
    mkdir -p ${core}
    cp -r "$CORE_SRC/." ${core}
    find ${core} ! -name core.a -exec touch {} +
    touch ${shellQuote(`${buildPath}/core/core.a`)}
    FIRST_DEP=$(find ${core} -name '*.d' -size +0 | head -n 1)
    OLD_ROOT=$( [ -z "$FIRST_DEP" ] || head -n 1 "$FIRST_DEP" | cut -d: -f1 | sed 's#/core/.*##')
    if [ -n "$OLD_ROOT" ] && [ "$OLD_ROOT" != ${shellQuote(buildPath)} ]; then
      find ${core} -name '*.d' -exec sed -i "s#$OLD_ROOT/#"${shellQuote(`${buildPath}/`)}"#g" {} +
    fi
  fi
fi`;
}

/** arduino-cli arguments that make ld look for its scripts in our folder first. */
function esp32LinkArgs(fqbn: string): string {
  if (!fqbn.startsWith("esp32:")) return "";
  return `--build-property ${shellQuote(ESP32_LINK_PROPERTY)}`;
}

/**
 * C++ flags that make g++ use our precompiled Arduino.h, which it checks against
 * the build's own flags first. Without that file, or when it doesn't fit, g++
 * reads the real header. `-fpch-preprocess` also lets arduino-cli's preprocessor
 * passes use it.
 */
function esp32CppFlags(fqbn: string): string {
  if (!fqbn.startsWith("esp32:")) return "";
  return `-I${boardCacheDir(fqbn)}/pch -fpch-preprocess`;
}

/**
 * Persists a freshly compiled non-LTO core (e.g. for boards without an image
 * core-cache like Arduino Nano) so subsequent sketches reuse it without
 * recompiling the AVR core. Best-effort: the build has already succeeded, so a
 * failed save must not fail the script under `set -e`.
 */
function buildSaveNoLtoCoreSnippet(fqbn: string, buildPath: string): string {
  const cacheSlug = sanitizeKey(fqbn);
  const targetDir = `/var/cache/embed-ide/core-cache-nolto/${cacheSlug}/core`;
  const imageDir = `/opt/toolchains/core-cache/${cacheSlug}/core`;
  return `if [ ! -f ${shellQuote(`${targetDir}/core.a`)} ] && [ ! -f ${shellQuote(`${imageDir}/core.a`)} ] && [ -f ${shellQuote(`${buildPath}/core/core.a`)} ]; then
  TMP_CORE=${shellQuote(`/var/cache/embed-ide/core-cache-nolto/${cacheSlug}/core.tmp.$$`)}
  {
    mkdir -p ${shellQuote(`/var/cache/embed-ide/core-cache-nolto/${cacheSlug}`)} &&
    rm -rf "$TMP_CORE" &&
    cp -r ${shellQuote(`${buildPath}/core`)} "$TMP_CORE" &&
    mv "$TMP_CORE" ${shellQuote(targetDir)}
  } || rm -rf "$TMP_CORE" || true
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
  const guestSrcDir =
    resolveWorkspaceGuestPath(guestProjectDir, pio.srcDir) ?? `${guestProjectDir}/src`;
  const guestIncludeDir =
    resolveWorkspaceGuestPath(guestProjectDir, pio.includeDir) ?? `${guestProjectDir}/include`;
  const guestLibDir =
    resolveWorkspaceGuestPath(guestProjectDir, pio.libDir) ?? `${guestProjectDir}/lib`;
  const guestLibdepsRoot =
    resolveWorkspaceGuestPath(guestProjectDir, pio.libdepsDir ?? ".pio/libdeps") ??
    `${guestProjectDir}/.pio/libdeps`;
  const guestLibdepsEnvDir = `${guestLibdepsRoot}/${pio.envName}`;

  const extraLibEntries: Array<{ bucket: string; dir: string }> = [];
  const stagedRootsSeen = new Set<string>([guestLibDir, guestLibdepsEnvDir]);
  (pio.libExtraDirs ?? []).forEach((dir, idx) => {
    const resolved = resolveWorkspaceGuestPath(guestProjectDir, dir);
    if (!resolved || stagedRootsSeen.has(resolved)) return;
    stagedRootsSeen.add(resolved);
    extraLibEntries.push({ bucket: `extra-${idx}`, dir: resolved });
  });

  const localLibEntries: Array<{ name: string; dir: string }> = [];
  const seenLocalDirs = new Set<string>();
  for (const dep of pio.localLibDeps ?? []) {
    const resolved = resolveWorkspaceGuestPath(guestProjectDir, dep.path);
    if (!resolved || seenLocalDirs.has(resolved)) continue;
    seenLocalDirs.add(resolved);
    const baseName = dep.alias?.trim() || resolved.split("/").pop() || "local_lib";
    localLibEntries.push({ name: baseName, dir: resolved });
  }

  const stageRoot = stageDirForPlatformIO(req.projectKey, req.fqbn, pio.envName, req.sketchPath);

  const categorized = categorizePlatformIOBuildFlags(pio.buildFlags ?? [], guestProjectDir);
  // The build cache's cores have default flags, and arduino-cli doesn't notice.
  const changesCore = [...categorized.cFlags, ...categorized.cppFlags, ...categorized.sFlags].some(
    (flag) => !/^-[IW]/.test(flag),
  );
  const cUserFlags = categorized.cFlags.map(formatArduinoPropertyArg).join(" ");
  const cppUserFlags = [
    ...categorized.cppFlags.map(formatArduinoPropertyArg),
    esp32CppFlags(req.fqbn),
  ]
    .join(" ")
    .trim();
  const sUserFlags = categorized.sFlags.map(formatArduinoPropertyArg).join(" ");
  const ldUserFlags = categorized.ldFlags.map(formatArduinoPropertyArg).join(" ");
  const ldUserLibs = categorized.ldLibs.map(formatArduinoPropertyArg).join(" ");

  const buildSrcFilter = pio.buildSrcFilter ?? [];
  const stageConfig = {
    stageRoot,
    srcDir: guestSrcDir,
    includeDir: guestIncludeDir,
    libDir: guestLibDir,
    libdepsDir: guestLibdepsEnvDir,
    localLibDirs: localLibEntries,
    cachedLibDirs: pio.cachedLibDirs ?? [],
    extraLibDirs: extraLibEntries,
    hasWorkspaceLibraries: !stagedRootsSeen.has("/workspace/libraries"),
    buildSrcFilter,
    libIgnore: pio.libIgnore ?? [],
  };

  const sourceStageSnippet =
    buildSrcFilter.length === 0
      ? `has_ino=0
for f in "$PIO_SRC_DIR"/*.ino; do
  [ -e "$f" ] || continue
  has_ino=1
  break
done
if [ "$has_ino" = "1" ]; then
  if [ -e "$PIO_SRC_DIR/sketch.ino" ]; then
    printf 'SKETCH_INO\\t%s\\n' "$PIO_SRC_DIR/sketch.ino" >> "$STAGE_ROOT/remap.tsv"
  else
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
fi`
      : ": # Sources filtered and staged by Python helper below";

  return `
set -eu
${toolchainSetup(req.fqbn)}
${buildCoreSeedSnippet(req.fqbn, buildPath, { useBuildCache: !changesCore })}
PIO_SRC_DIR=${shellQuote(guestSrcDir)}
PIO_INCLUDE_DIR=${shellQuote(guestIncludeDir)}
if [ ! -d "$PIO_SRC_DIR" ]; then
  printf '[embed-ide] PlatformIO src_dir not found: %s\\n' "$PIO_SRC_DIR" >&2
  exit 1
fi
STAGE_ROOT=${shellQuote(stageRoot)}
STAGE_SKETCH="$STAGE_ROOT/sketch"
STAGE_LIBS="$STAGE_ROOT/libs"
rm -rf "$STAGE_ROOT"
mkdir -p "$STAGE_SKETCH" "$STAGE_LIBS"
: > "$STAGE_ROOT/remap.tsv"
: > "$STAGE_ROOT/lib-buckets.txt"
: > "$STAGE_ROOT/extra-includes.txt"
${sourceStageSnippet}
/opt/toolchains/bin/python3 - ${shellQuote(JSON.stringify(stageConfig))} <<'PY'
import fnmatch
import json
import os
import posixpath
import re
import sys

cfg = json.loads(sys.argv[1])
stage_root = cfg["stageRoot"]
stage_sketch = os.path.join(stage_root, "sketch")
stage_libs = os.path.join(stage_root, "libs")
remap_lines = []
extra_includes = []
buckets = []
seen_lib_names = set()
ignore_set = {x.strip().lower() for x in cfg.get("libIgnore", []) if x.strip()}

def match_pio_pattern(rel_posix, pat):
    pat = pat.strip().lstrip("/")
    if not pat:
        return False
    if pat in ("*", "**"):
        return True
    is_dir = pat.endswith("/")
    core = pat[:-1] if is_dir else pat
    # Translate **/, **, *, ? to regex
    i = 0
    rx = ["^"]
    n = len(core)
    while i < n:
        if core.startswith("**/", i):
            rx.append("(?:.+/)?")
            i += 3
        elif core.startswith("**", i):
            rx.append(".*")
            i += 2
        elif core[i] == "*":
            rx.append("[^/]*")
            i += 1
        elif core[i] == "?":
            rx.append("[^/]")
            i += 1
        else:
            rx.append(re.escape(core[i]))
            i += 1
    if is_dir:
        rx.append("(?:/.*)?$")
    else:
        rx.append("$")
    return re.match("".join(rx), rel_posix) is not None

filters = cfg.get("buildSrcFilter") or []
if filters:
    src_dir = cfg["srcDir"]
    has_plus = any(r.startswith("+<") for r in filters)
    all_files = []
    for root, dirnames, filenames in os.walk(src_dir):
        dirnames[:] = sorted(d for d in dirnames if d not in (".git", ".svn", ".pio"))
        for fname in sorted(filenames):
            if fname.startswith("."):
                continue
            full = os.path.join(root, fname)
            rel = os.path.relpath(full, src_dir).replace(os.sep, "/")
            all_files.append((rel, full))

    has_real_sketch_ino = False
    for rel, full in all_files:
        included = not has_plus
        for rule in filters:
            op = rule[0]
            pat = rule[2:-1]
            if match_pio_pattern(rel, pat):
                included = (op == "+")
        if not included:
            continue
        if "/" not in rel and rel.lower().endswith(".ino"):
            dst = os.path.join(stage_sketch, rel)
            os.symlink(full, dst)
            if rel == "sketch.ino":
                has_real_sketch_ino = True
                remap_lines.append(f"SKETCH_INO\\t{full}")
        else:
            dst = os.path.join(stage_sketch, "src", rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            os.symlink(full, dst)

    if not has_real_sketch_ino and not os.path.exists(os.path.join(stage_sketch, "sketch.ino")):
        open(os.path.join(stage_sketch, "sketch.ino"), "wb").close()

def read_prop_name(lib_entry):
    prop_file = os.path.join(lib_entry, "library.properties")
    if not os.path.isfile(prop_file):
        return None
    try:
        with open(prop_file, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                if line.lower().startswith("name="):
                    val = line.split("=", 1)[1].strip()
                    if val:
                        return val
    except OSError:
        pass
    return None

def symlink_merged_tree(tree_root, dst_root, overwrite, record_remap):
    for root, dirnames, filenames in os.walk(tree_root):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
        rel_dir = os.path.relpath(root, tree_root)
        target_dir = dst_root if rel_dir == "." else os.path.join(dst_root, rel_dir)
        os.makedirs(target_dir, exist_ok=True)
        for fname in sorted(filenames):
            if fname.startswith("."):
                continue
            src_file = os.path.join(root, fname)
            dst_file = os.path.join(target_dir, fname)
            if os.path.lexists(dst_file):
                if not overwrite:
                    continue
                os.unlink(dst_file)
            os.symlink(src_file, dst_file)
            if record_remap:
                remap_lines.append(f"FILE\\t{dst_file}\\t{src_file}")

staged_libs_info = []

def stage_single_lib(lib_entry, lib_name, bucket_dir, record_prefix=False):
    clean_name = re.sub(r"[\\r\\n/\\\\]+", "_", lib_name).strip() or "lib"
    prop_name = read_prop_name(lib_entry)
    check_keys = {clean_name.lower(), os.path.basename(lib_entry).lower()}
    if prop_name:
        check_keys.add(prop_name.lower())
    if any(k in ignore_set for k in check_keys):
        return False
    dedup_key = (prop_name or clean_name).lower()
    if dedup_key in seen_lib_names:
        return False
    seen_lib_names.add(dedup_key)

    has_src = os.path.isdir(os.path.join(lib_entry, "src"))
    has_inc = os.path.isdir(os.path.join(lib_entry, "include"))
    has_props = os.path.isfile(os.path.join(lib_entry, "library.properties"))
    dst_lib = os.path.join(bucket_dir, clean_name)

    if has_src and (has_inc or not has_props):
        os.makedirs(dst_lib, exist_ok=True)
        for entry in sorted(os.scandir(lib_entry), key=lambda e: e.name):
            if entry.name.startswith("."):
                continue
            if has_inc and entry.name in ("src", "include"):
                continue
            os.symlink(entry.path, os.path.join(dst_lib, entry.name))
        if has_inc:
            merged_src = os.path.join(dst_lib, "src")
            symlink_merged_tree(os.path.join(lib_entry, "src"), merged_src, True, record_prefix)
            symlink_merged_tree(os.path.join(lib_entry, "include"), merged_src, False, True)
            if record_prefix:
                remap_lines.append(f"PREFIX\\t{dst_lib}/\\t{lib_entry}/")
        elif record_prefix:
            remap_lines.append(f"PREFIX\\t{dst_lib}/\\t{lib_entry}/")
        if not has_props:
            safe_lib_name = clean_name.replace("\\r", " ").replace("\\n", " ")
            with open(os.path.join(dst_lib, "library.properties"), "w", encoding="utf-8") as f:
                f.write(
                    f"name={safe_lib_name}\\nversion=0.0.0\\nauthor=local\\n"
                    "maintainer=local\\nsentence=Local PlatformIO library\\n"
                    "paragraph=\\ncategory=Uncategorized\\nurl=\\narchitectures=*\\n"
                )
    else:
        os.symlink(lib_entry, dst_lib)
        if record_prefix:
            remap_lines.append(f"PREFIX\\t{dst_lib}/\\t{lib_entry}/")

    if not has_src and has_inc:
        inc_path = os.path.join(lib_entry, "include")
        extra_includes.append(f"-I{inc_path}")

    staged_libs_info.append({
        "dst_lib": dst_lib,
        "has_src": has_src,
    })
    return True

def stage_root_bucket(root_dir, bucket_name):
    if not root_dir or not os.path.isdir(root_dir):
        return
    bucket_dir = os.path.join(stage_libs, bucket_name)
    os.makedirs(bucket_dir, exist_ok=True)
    added = False
    for entry in sorted(os.scandir(root_dir), key=lambda e: e.name):
        if entry.name.startswith(".") or not entry.is_dir():
            continue
        if stage_single_lib(entry.path, entry.name, bucket_dir, record_prefix=False):
            added = True
    if added:
        buckets.append(bucket_dir)

stage_root_bucket(cfg.get("libDir"), "lib")
stage_root_bucket(cfg.get("libdepsDir"), "libdeps")

local_entries = cfg.get("localLibDirs") or []
if local_entries:
    local_bucket = os.path.join(stage_libs, "local")
    os.makedirs(local_bucket, exist_ok=True)
    added = False
    for item in local_entries:
        ldir = item.get("dir")
        if ldir and os.path.isdir(ldir):
            if stage_single_lib(ldir, item.get("name") or os.path.basename(ldir), local_bucket, record_prefix=True):
                added = True
    if added:
        buckets.append(local_bucket)

cached_dirs = cfg.get("cachedLibDirs") or []
if cached_dirs:
    cached_bucket = os.path.join(stage_libs, "cached")
    os.makedirs(cached_bucket, exist_ok=True)
    added = False
    for cdir in cached_dirs:
        if cdir and os.path.isdir(cdir):
            cname = read_prop_name(cdir) or os.path.basename(cdir)
            if stage_single_lib(cdir, cname, cached_bucket, record_prefix=False):
                added = True
    if added:
        buckets.append(cached_bucket)

for extra in cfg.get("extraLibDirs") or []:
    stage_root_bucket(extra.get("dir"), extra.get("bucket"))

if cfg.get("hasWorkspaceLibraries"):
    stage_root_bucket("/workspace/libraries", "workspace-libraries")

# arduino-cli only indexes headers directly in <lib>/src/*.h; synthesize a 0-byte
# top-level marker header + #include trigger for libraries whose public headers live
# in subdirectories like <lib>/src/Foo/api.h (or <lib>/include/Foo/api.h).
HEADER_EXTS = (".h", ".hpp", ".hh", ".hxx")
CODE_EXTS = (".ino", ".cpp", ".cc", ".cxx", ".c", ".h", ".hpp", ".hh", ".hxx", ".s")
INCLUDE_RE = re.compile(r'^\\s*#\\s*include\\s*[<"]([^>"]+)[">]', re.MULTILINE)

def collect_nested_headers(src_root):
    nested = set()
    if not os.path.isdir(src_root):
        return nested
    for root, dirnames, filenames in os.walk(src_root, followlinks=True):
        dirnames[:] = [d for d in dirnames if not d.startswith(".")]
        rel_dir = os.path.relpath(root, src_root).replace(os.sep, "/")
        if rel_dir == ".":
            continue
        for fname in filenames:
            if fname.lower().endswith(HEADER_EXTS):
                nested.add(f"{rel_dir}/{fname}")
    return nested

def scan_includes(tree_root):
    incs = set()
    if not tree_root or not os.path.isdir(tree_root):
        return incs
    for root, dirnames, filenames in os.walk(tree_root, followlinks=True):
        dirnames[:] = [d for d in dirnames if not d.startswith(".")]
        for fname in filenames:
            if not fname.lower().endswith(CODE_EXTS):
                continue
            fpath = os.path.join(root, fname)
            try:
                with open(fpath, "r", encoding="utf-8", errors="ignore") as f:
                    for m in INCLUDE_RE.finditer(f.read()):
                        inc = m.group(1).replace("\\\\", "/").strip()
                        if "/" in inc:
                            incs.add(inc)
            except OSError:
                pass
    return incs

def materialize_stage_dir(dir_path):
    abs_path = os.path.abspath(dir_path)
    abs_stage_libs = os.path.abspath(stage_libs)
    if not abs_path.startswith(abs_stage_libs + os.sep):
        raise RuntimeError(f"Refusing to materialize path outside staging dir: {abs_path}")
    if os.path.islink(abs_path):
        real_target = os.path.realpath(abs_path)
        os.unlink(abs_path)
        os.makedirs(abs_path, exist_ok=True)
        for entry in sorted(os.scandir(real_target), key=lambda e: e.name):
            if entry.name.startswith("."):
                continue
            os.symlink(entry.path, os.path.join(abs_path, entry.name))
    elif not os.path.isdir(abs_path):
        os.makedirs(abs_path, exist_ok=True)

nested_lib_candidates = []
for lib_info in staged_libs_info:
    if not lib_info["has_src"]:
        continue
    nested = collect_nested_headers(os.path.join(lib_info["dst_lib"], "src"))
    if nested:
        nested_lib_candidates.append((lib_info["dst_lib"], nested))

if nested_lib_candidates:
    discovered_incs = scan_includes(stage_sketch)
    if cfg.get("includeDir") and os.path.isdir(cfg["includeDir"]):
        discovered_incs |= scan_includes(cfg["includeDir"])
    triggered_indices = set()
    changed = True
    while changed:
        changed = False
        for idx, (dst_lib, nested_set) in enumerate(nested_lib_candidates):
            if idx in triggered_indices:
                continue
            if discovered_incs & nested_set:
                triggered_indices.add(idx)
                discovered_incs |= scan_includes(os.path.join(dst_lib, "src"))
                changed = True

    if triggered_indices:
        dep_lines = []
        for idx in sorted(triggered_indices):
            dst_lib, _ = nested_lib_candidates[idx]
            materialize_stage_dir(dst_lib)
            dst_src = os.path.join(dst_lib, "src")
            materialize_stage_dir(dst_src)
            marker_name = f"__embed_ide_pio_lib_{idx}.h"
            open(os.path.join(dst_src, marker_name), "wb").close()
            dep_lines.append(f"#include <{marker_name}>")
        with open(os.path.join(stage_sketch, "__embed_ide_pio_deps.ino"), "w", encoding="utf-8") as f:
            f.write("\\n".join(dep_lines) + "\\n")

with open(os.path.join(stage_root, "remap.tsv"), "a", encoding="utf-8") as f:
    for line in remap_lines:
        f.write(line + "\\n")

with open(os.path.join(stage_root, "lib-buckets.txt"), "w", encoding="utf-8") as f:
    for b in buckets:
        f.write(b + "\\n")

def fmt_tok(tok):
    if not tok:
        return '""'
    if not any(c.isspace() or c in ('"', chr(39), chr(92)) for c in tok):
        return tok
    if "'" not in tok:
        return f"'{tok}'"
    if '"' not in tok:
        return f'"{tok}"'
    sep = '"' + "'" + '"'
    return sep.join(f"'{p}'" for p in tok.split("'"))

with open(os.path.join(stage_root, "extra-includes.txt"), "w", encoding="utf-8") as f:
    f.write(" ".join(fmt_tok(x) for x in extra_includes))
PY
LIB_ARGS=()
while IFS= read -r bucket; do
  [ -n "$bucket" ] || continue
  LIB_ARGS+=(--libraries "$bucket")
done < "$STAGE_ROOT/lib-buckets.txt"
EXTRA_LIB_INCLUDES="$(cat "$STAGE_ROOT/extra-includes.txt")"
INC_FLAGS=${shellQuote(formatArduinoPropertyArg(`-I${guestSrcDir}`))}
if [ -d "$PIO_INCLUDE_DIR" ]; then
  INC_FLAGS="$INC_FLAGS "${shellQuote(formatArduinoPropertyArg(`-I${guestIncludeDir}`))}
fi
BASE_INCLUDES="${"${INC_FLAGS}${EXTRA_LIB_INCLUDES:+ $EXTRA_LIB_INCLUDES}"}"
CPP_USER_FLAGS=${shellQuote(cppUserFlags)}
C_USER_FLAGS=${shellQuote(cUserFlags)}
S_USER_FLAGS=${shellQuote(sUserFlags)}
LD_USER_FLAGS=${shellQuote(ldUserFlags)}
LD_USER_LIBS=${shellQuote(ldUserLibs)}
PROP_ARGS=(${esp32LinkArgs(req.fqbn)})
PROP_ARGS+=(--build-property "compiler.cpp.extra_flags=${"${BASE_INCLUDES}${CPP_USER_FLAGS:+ $CPP_USER_FLAGS}"}")
PROP_ARGS+=(--build-property "compiler.c.extra_flags=${"${BASE_INCLUDES}${C_USER_FLAGS:+ $C_USER_FLAGS}"}")
if [ -n "$S_USER_FLAGS" ]; then
  PROP_ARGS+=(--build-property "compiler.S.extra_flags=${"${BASE_INCLUDES} $S_USER_FLAGS"}")
fi
if [ -n "$LD_USER_FLAGS" ]; then
  PROP_ARGS+=(--build-property "compiler.c.elf.extra_flags=$LD_USER_FLAGS")
fi
if [ -n "$LD_USER_LIBS" ]; then
  COMBINE_PATTERN=$(/opt/toolchains/bin/python3 - ${shellQuote(req.fqbn)} "$STAGE_SKETCH" "$LD_USER_LIBS" <<'PY'
import subprocess
import sys

fqbn, sketch_dir, ld_libs = sys.argv[1], sys.argv[2], sys.argv[3]
out = subprocess.check_output(
    ["/opt/toolchains/bin/arduino-cli", "compile", "--show-properties=unexpanded", "--fqbn", fqbn, sketch_dir],
    text=True,
    stderr=subprocess.DEVNULL,
)
pattern = ""
for line in out.splitlines():
    if line.startswith("recipe.c.combine.pattern="):
        pattern = line.split("=", 1)[1]
        break
if pattern:
    if "-Wl,--end-group" in pattern:
        pattern = pattern.replace("-Wl,--end-group", f"{ld_libs} -Wl,--end-group", 1)
    elif '"{build.path}/{archive_file}"' in pattern:
        pattern = pattern.replace('"{build.path}/{archive_file}"', f'{ld_libs} "{{build.path}}/{{archive_file}}"', 1)
    elif "{object_files}" in pattern:
        pattern = pattern.replace("{object_files}", f"{{object_files}} {ld_libs}", 1)
    else:
        pattern = f"{pattern} {ld_libs}"
    print(pattern, end="")
PY
  )
  if [ -n "$COMBINE_PATTERN" ]; then
    PROP_ARGS+=(--build-property "recipe.c.combine.pattern=$COMBINE_PATTERN")
  fi
fi
${esp32BuildPropsSnippet(req.fqbn, "STAGE_SKETCH")}
/opt/toolchains/bin/arduino-cli compile${verboseFlag} -j ${jobs} --fqbn ${shellQuote(req.fqbn)} --no-color --build-path ${shellQuote(buildPath)} ${'${LIB_ARGS[@]+"${LIB_ARGS[@]}"}'} ${'${PROP_ARGS[@]+"${PROP_ARGS[@]}"}'} ${'${ESP32_PROPS[@]+"${ESP32_PROPS[@]}"}'} "$STAGE_SKETCH"
`;
}

export function buildCompileScript(
  req: CompileRequest,
  buildPath: string,
  { disableLto = isAvrNoLtoFqbn(req.fqbn) }: { disableLto?: boolean } = {},
): string {
  if (req.platformio) {
    return buildPlatformIOCompileScript(req, buildPath, req.platformio);
  }
  const jobs = Math.max(1, req.cpus ?? 1);
  const verboseFlag = req.verbose ? " -v" : "";
  const guestSketch = resolveGuestSketchPath(req.sketchPath);
  const cppFlags = esp32CppFlags(req.fqbn);
  const esp32CppArgs = cppFlags
    ? `--build-property ${shellQuote(`compiler.cpp.extra_flags=${cppFlags}`)}`
    : "";
  const noLtoArgs = disableLto ? buildAvrNoLtoPropertyArgs() : "";
  const saveCore = disableLto ? buildSaveNoLtoCoreSnippet(req.fqbn, buildPath) : "";

  return `
set -eu
${toolchainSetup(req.fqbn)}
${buildCoreSeedSnippet(req.fqbn, buildPath, { disableLto })}
${arduinoSketchPaths(guestSketch, buildPath)}
if [ "$SKETCH" != "$ORIGINAL_SKETCH" ]; then
  rm -rf "$SKETCH"
  mkdir -p "$SKETCH"
  cp -R "$ORIGINAL_SKETCH/." "$SKETCH"
  : > "$SKETCH/$(basename "$SKETCH").ino"
fi
LIB_FLAG=""
if [ -d /workspace/libraries ]; then
  LIB_FLAG="--libraries /workspace/libraries"
fi
${esp32BuildPropsSnippet(req.fqbn, "SKETCH")}
/opt/toolchains/bin/arduino-cli compile${verboseFlag} -j ${jobs} --fqbn ${shellQuote(req.fqbn)} --no-color --build-path ${shellQuote(buildPath)} ${esp32LinkArgs(req.fqbn)} ${esp32CppArgs} ${noLtoArgs} $LIB_FLAG ${'${ESP32_PROPS[@]+"${ESP32_PROPS[@]}"}'} "$SKETCH"
${saveCore}
`;
}

function stagedArduinoSketchPath(guestSketch: string, buildPath: string): string {
  const name = normalizePosixPath(guestSketch).split("/").at(-1) || "sketch";
  return `${buildPath}-arduino-sketch/${name}`;
}

// Arduino CLI requires a primary sketch file with the same name as its directory.
function arduinoSketchPaths(guestSketch: string, buildPath: string): string {
  return `
ORIGINAL_SKETCH=${shellQuote(guestSketch)}
SKETCH="$ORIGINAL_SKETCH"
MAIN="$SKETCH/$(basename "$SKETCH")"
if [ ! -e "$MAIN.ino" ] && [ ! -L "$MAIN.ino" ] && [ ! -f "$MAIN.pde" ]; then
  for source in "$SKETCH"/*.ino "$SKETCH"/*.pde; do
    [ -f "$source" ] || continue
    SKETCH=${shellQuote(stagedArduinoSketchPath(guestSketch, buildPath))}
    break
  done
fi
`;
}

export function buildUploadScript(req: UploadRequest, buildPath: string): string {
  const port = req.port ?? "/dev/ttyACM0";
  if (req.platformio) {
    const stageSketch = `${stageDirForPlatformIO(req.projectKey, req.fqbn, req.platformio.envName, req.sketchPath)}/sketch`;
    const speedFlag =
      req.platformio.uploadSpeed &&
      Number.isFinite(req.platformio.uploadSpeed) &&
      req.platformio.uploadSpeed > 0
        ? ` --upload-property ${shellQuote(`upload.speed=${Math.floor(req.platformio.uploadSpeed)}`)}`
        : "";
    return `
set -eu
${toolchainSetup(req.fqbn)}
mkdir -p ${shellQuote(stageSketch)}
[ -e ${shellQuote(`${stageSketch}/sketch.ino`)} ] || : > ${shellQuote(`${stageSketch}/sketch.ino`)}
/opt/toolchains/bin/arduino-cli upload --fqbn ${shellQuote(req.fqbn)} -p ${shellQuote(port)} --input-dir ${shellQuote(buildPath)}${speedFlag} ${shellQuote(stageSketch)}
`;
  }
  const guestSketch = resolveGuestSketchPath(req.sketchPath);

  return `
set -eu
${toolchainSetup(req.fqbn)}
${arduinoSketchPaths(guestSketch, buildPath)}
/opt/toolchains/bin/arduino-cli upload --fqbn ${shellQuote(req.fqbn)} -p ${shellQuote(port)} --input-dir ${shellQuote(buildPath)} "$SKETCH"
`;
}

export function parseStageRemapTsv(raw: string): {
  stagedFileMap: Record<string, string>;
  hasRealSketchIno: boolean;
} {
  const stagedFileMap: Record<string, string> = {};
  let hasRealSketchIno = false;

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line) continue;
    const parts = line.split("\t");
    if (parts[0] === "SKETCH_INO") {
      hasRealSketchIno = true;
      continue;
    }
    if ((parts[0] === "FILE" || parts[0] === "PREFIX") && parts[1] && parts[2]) {
      const origin = parts[2].replace(/^\/workspace(?=\/|$)/, "") || "/";
      stagedFileMap[parts[1]] = origin;
    }
  }

  return { stagedFileMap, hasRealSketchIno };
}

/**
 * A hash of what a build depends on besides its own script. Paths, sizes and
 * times are what arduino-cli compares too. The VM keeps those for up to a second,
 * which can hide an edit; `fresh` waits that out. node_modules is left out: 10,000
 * files take a minute to list.
 */
async function buildInputs(
  vm: KernelHandle,
  signal?: AbortSignal,
  { fresh = false } = {},
): Promise<string> {
  const script = `${fresh ? "sleep 1.1; " : ""}find /workspace \\( -name .git -o -name node_modules \\) -prune -o -type f -printf '%p %s %T@\\n' | sort | sha256sum`;
  return (await vm.exec("bash", ["-c", script], { signal })).stdout;
}

/**
 * Whether the last build's result is there and `buildInputs` covers it: the
 * compiler's dependency files must not name anything in node_modules.
 */
async function hasReusableOutput(
  vm: KernelHandle,
  buildPath: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const script = `ls ${shellQuote(buildPath)}/*.elf && ! grep -rqF --include='*.d' --exclude-dir=core /node_modules/ ${shellQuote(buildPath)}`;
  return (await vm.exec("bash", ["-c", script], { signal })).exitCode === 0;
}

interface FinishedBuild {
  script: string;
  inputs: string;
  log: string;
}

export class ArduinoCliAdapter implements ToolchainAdapter {
  readonly id = "arduino-cli";
  /** Last successful build per build path. */
  readonly #finished = new WeakMap<KernelHandle, Map<string, FinishedBuild>>();

  listBoardPresets(): readonly BoardPreset[] {
    return BOARD_PRESETS;
  }

  buildPathFor(projectKey: string, fqbn: string, envName?: string, sketchPath?: string): string {
    return buildPathForProject(projectKey, fqbn, envName, sketchPath);
  }

  async compile(vm: KernelHandle, req: CompileRequest): Promise<CommandOutcome> {
    req.signal?.throwIfAborted();
    const start = performance.now();
    const buildPath = this.buildPathFor(
      req.projectKey,
      req.fqbn,
      req.platformio?.envName,
      req.sketchPath,
    );
    const script = buildCompileScript(req, buildPath);
    if (req.fqbn.startsWith("esp32:")) await installEsp32LinkerScript(vm);

    let builds = this.#finished.get(vm);
    if (!builds) this.#finished.set(vm, (builds = new Map()));
    const last = builds.get(buildPath);
    // Read before building, so that an edit made meanwhile isn't missed.
    let inputs = await buildInputs(vm, req.signal);
    let exitCode = 0;
    const mayReuse =
      last?.script === script &&
      // For what dependency files leave out, such as libraries passed to the linker.
      !script.includes("node_modules") &&
      inputs !== "" &&
      last.inputs === inputs &&
      (await hasReusableOutput(vm, buildPath, req.signal));
    if (mayReuse) inputs = await buildInputs(vm, req.signal, { fresh: true });
    if (mayReuse && last.inputs === inputs) {
      req.onLog?.(last.log);
      req.onLog?.("[embed-ide] Nothing changed since the last build, so it was reused.\n");
    } else {
      builds.delete(buildPath);
      let log = "";
      const onLog = (chunk: string) => {
        log += chunk;
        req.onLog?.(chunk);
      };
      exitCode = await runStreamingBash(vm, script, onLog, req.signal);
      if (
        exitCode !== 0 &&
        !req.platformio &&
        isAvrNoLtoFqbn(req.fqbn) &&
        isAvrFlashOverflow(log)
      ) {
        onLog("\n[embed-ide] Sketch exceeded flash limit without LTO; retrying with LTO...\n");
        const ltoScript = buildCompileScript(req, buildPath, { disableLto: false });
        exitCode = await runStreamingBash(vm, ltoScript, onLog, req.signal);
      }
      if (exitCode === 0) builds.set(buildPath, { script, inputs, log });
    }
    let stagedFileMap: Record<string, string> | undefined;
    let hasRealSketchIno: boolean | undefined;

    if (req.platformio) {
      const stageRoot = stageDirForPlatformIO(
        req.projectKey,
        req.fqbn,
        req.platformio.envName,
        req.sketchPath,
      );
      try {
        const remapRes = await vm.exec("cat", [`${stageRoot}/remap.tsv`], { signal: req.signal });
        req.signal?.throwIfAborted();
        if (remapRes.exitCode === 0 && remapRes.stdout) {
          const parsed = parseStageRemapTsv(remapRes.stdout);
          stagedFileMap = parsed.stagedFileMap;
          hasRealSketchIno = parsed.hasRealSketchIno;
        }
      } catch {
        req.signal?.throwIfAborted();
        // Ignore remap read failures on aborted early failures.
      }
    } else {
      const guestSketch = resolveGuestSketchPath(req.sketchPath);
      const workspacePath = guestSketch.replace(/^\/workspace(?=\/|$)/, "").replace(/\/$/, "");
      stagedFileMap = {
        [`${stagedArduinoSketchPath(guestSketch, buildPath)}/`]: `${workspacePath}/`,
      };
    }

    return {
      exitCode,
      durationMs: Math.round(performance.now() - start),
      buildPath,
      simulationHex:
        exitCode === 0 && req.fqbn.includes(":avr:")
          ? buildPath +
            "/" +
            (req.platformio ? "sketch" : resolveGuestSketchPath(req.sketchPath).split("/").at(-1)) +
            ".ino.hex"
          : undefined,
      ...(stagedFileMap ? { stagedFileMap } : {}),
      ...(hasRealSketchIno !== undefined ? { hasRealSketchIno } : {}),
    };
  }

  async upload(vm: KernelHandle, req: UploadRequest): Promise<CommandOutcome> {
    req.signal?.throwIfAborted();
    const start = performance.now();
    const buildPath = this.buildPathFor(
      req.projectKey,
      req.fqbn,
      req.platformio?.envName,
      req.sketchPath,
    );
    const script = buildUploadScript(req, buildPath);

    const exitCode = await runStreamingBash(vm, script, req.onLog, req.signal);
    return {
      exitCode,
      durationMs: Math.round(performance.now() - start),
      buildPath,
    };
  }
}
