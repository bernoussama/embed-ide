import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { KernelHandle } from "unkernel/web";
import { describe, expect, it, vi } from "vite-plus/test";
import { isBuildAbortError } from "../kernel/build-abort.ts";
import {
  ArduinoCliAdapter,
  buildCompileScript,
  buildPathForProject,
  buildUploadScript,
  formatArduinoPropertyArg,
  formatSketchYaml,
  inferBoardFromUsbInfo,
  isAvrFlashOverflow,
  isAvrNoLtoFqbn,
  parseArduinoMemoryUsage,
  parseCompilerProblems,
  parseSketchYamlFqbn,
  parseStageRemapTsv,
  remapCompilerPath,
  resolveBoardFqbn,
  resolveWorkspaceGuestPath,
  stageDirForPlatformIO,
  stripAnsi,
} from "./arduino-cli.ts";

describe("ArduinoCliAdapter board resolution", () => {
  it("parses and formats sketch.yaml default_fqbn", () => {
    const yaml = formatSketchYaml("esp32:esp32:esp32s3");
    expect(parseSketchYamlFqbn(yaml)).toBe("esp32:esp32:esp32s3");

    expect(
      parseSketchYamlFqbn(`
        # comment
        default_fqbn: "arduino:avr:nano" # inline comment
      `),
    ).toBe("arduino:avr:nano");

    expect(parseSketchYamlFqbn("default_profile: only_profile")).toBeNull();
  });

  it("infers board presets from USB VID/PID hints", () => {
    expect(inferBoardFromUsbInfo({ usbVendorId: 0x2341, usbProductId: 0x0043 })).toBe(
      "arduino:avr:uno",
    );
    expect(inferBoardFromUsbInfo({ usbVendorId: 0x0403, usbProductId: 0x6015 })).toBe(
      "arduino:avr:nano",
    );
    expect(inferBoardFromUsbInfo({ usbVendorId: 0x10c4, usbProductId: 0xea60 })).toBe(
      "esp32:esp32:esp32",
    );
    expect(inferBoardFromUsbInfo({ usbVendorId: 0x10c4, usbProductId: 0xea70 })).toBe(
      "esp32:esp32:esp32",
    );
    expect(inferBoardFromUsbInfo({ usbVendorId: 0x1a86, usbProductId: 0x7522 })).toBe(
      "esp32:esp32:esp32",
    );
    expect(inferBoardFromUsbInfo({ usbVendorId: 0x303a, usbProductId: 0x1001 })).toBe(
      "esp32:esp32:esp32s3",
    );
    expect(inferBoardFromUsbInfo({ usbVendorId: 0x303a, usbProductId: 0x9999 })).toBe(
      "esp32:esp32:esp32c3",
    );
    expect(inferBoardFromUsbInfo({ usbVendorId: 0xdead })).toBeNull();
  });

  it("follows precedence: sketch.yaml > platformio.ini > saved preference > USB hint > default", () => {
    expect(
      resolveBoardFqbn({
        sketchYamlText: "default_fqbn: esp32:esp32:esp32c3\n",
        platformioFqbn: "esp32:esp32:esp32s3",
        savedFqbn: "arduino:avr:nano",
        usbInfo: { usbVendorId: 0x2341, usbProductId: 0x0043 },
        defaultFqbn: "arduino:avr:uno",
      }),
    ).toEqual({ fqbn: "esp32:esp32:esp32c3", source: "sketch.yaml" });

    expect(
      resolveBoardFqbn({
        sketchYamlText: null,
        platformioFqbn: "esp32:esp32:esp32s3",
        savedFqbn: "arduino:avr:nano",
        usbInfo: { usbVendorId: 0x2341, usbProductId: 0x0043 },
        defaultFqbn: "arduino:avr:uno",
      }),
    ).toEqual({ fqbn: "esp32:esp32:esp32s3", source: "platformio.ini" });

    expect(
      resolveBoardFqbn({
        sketchYamlText: null,
        platformioFqbn: null,
        savedFqbn: "arduino:avr:nano",
        usbInfo: { usbVendorId: 0x10c4, usbProductId: 0xea60 },
        defaultFqbn: "arduino:avr:uno",
      }),
    ).toEqual({ fqbn: "arduino:avr:nano", source: "saved-preference" });

    expect(
      resolveBoardFqbn({
        sketchYamlText: null,
        savedFqbn: null,
        usbInfo: { usbVendorId: 0x10c4, usbProductId: 0xea60 },
        defaultFqbn: "arduino:avr:uno",
      }),
    ).toEqual({ fqbn: "esp32:esp32:esp32", source: "usb-hint" });

    expect(
      resolveBoardFqbn({
        sketchYamlText: null,
        savedFqbn: null,
        usbInfo: null,
        defaultFqbn: "esp32:esp32:esp32s3",
      }),
    ).toEqual({ fqbn: "esp32:esp32:esp32s3", source: "default" });
  });

  it("generates offline compile and upload scripts with minimal per-family data shims", () => {
    const buildPath = buildPathForProject("starter", "arduino:avr:uno");
    const compileScript = buildCompileScript(
      {
        projectKey: "starter",
        sketchPath: "/blink-avr",
        fqbn: "arduino:avr:uno",
        cpus: 4,
      },
      buildPath,
    );
    expect(compileScript).toContain("export ARDUINO_DIRECTORIES_DATA=/tmp/arduino-data-avr");
    expect(compileScript).toContain("ARDUINO_UPDATER_ENABLE_NOTIFICATION=false");
    expect(compileScript).toContain("ARDUINO_METRICS_ENABLED=false");
    expect(compileScript).toContain("NO_COLOR=1");
    expect(compileScript).toContain("/tmp/arduino-data-avr/library_index.json");
    expect(compileScript).toContain("/tmp/arduino-data-avr/package_index.json");
    expect(compileScript).toContain("arduino-cli compile -j 4 --fqbn 'arduino:avr:uno' --no-color");
    expect(compileScript).toContain(
      "compiler.c.elf.flags={compiler.warning_flags} -Os -g -Wl,--gc-sections",
    );
    expect(compileScript).not.toContain("-flto");

    const esp32Script = buildCompileScript(
      { projectKey: "starter", sketchPath: "/blink-esp32", fqbn: "esp32:esp32:esp32", cpus: 4 },
      buildPathForProject("starter", "esp32:esp32:esp32"),
    );
    expect(esp32Script).toContain("export ARDUINO_DIRECTORIES_DATA=/tmp/arduino-data-esp32");
    expect(esp32Script).not.toContain("arduino-data-avr");
    // The quotes inside the property split it into two linker arguments.
    expect(esp32Script).toContain(
      `--build-property 'compiler.c.elf.cmd={compiler.prefix}g++" "-L/tmp/embed-ide/ld/{build.mcu}'`,
    );
    expect(esp32Script).toContain(
      "--build-property 'compiler.cpp.extra_flags=-I/opt/build-cache/esp32_esp32_esp32/pch -fpch-preprocess'",
    );
    expect(compileScript).not.toContain("compiler.cpp.extra_flags");
    expect(esp32Script).not.toContain("compiler.c.elf.flags");
  });

  it("skips the merged ESP32 flash image but leaves AVR builds alone", () => {
    const skip = "recipe.hooks.objcopy.postobjcopy.3.pattern=true";
    const esp32Script = buildCompileScript(
      { projectKey: "starter", sketchPath: "/blink-esp32", fqbn: "esp32:esp32:esp32", cpus: 2 },
      "/build",
    );
    expect(esp32Script).toContain(skip);
    expect(esp32Script).toMatch(/arduino-cli compile .*"\$\{ESP32_PROPS\[@\]\}"/);
    const avrScript = buildCompileScript(
      { projectKey: "starter", sketchPath: "/blink-avr", fqbn: "arduino:avr:uno", cpus: 2 },
      "/build",
    );
    expect(avrScript).not.toContain(skip);
  });

  it("strips ANSI escape sequences from compiler logs", () => {
    const colored =
      "\u001b[92mUsed platform\u001b[0m \u001b[93marduino:avr\u001b[0m \u001b[90m1.8.8\u001b[0m";
    expect(stripAnsi(colored)).toBe("Used platform arduino:avr 1.8.8");
  });

  it("generates offline upload script with minimal data shim", () => {
    const buildPath = buildPathForProject("starter", "arduino:avr:uno");

    const uploadScript = buildUploadScript(
      {
        projectKey: "starter",
        sketchPath: "/blink-avr",
        fqbn: "arduino:avr:uno",
        port: "/dev/ttyACM0",
      },
      buildPath,
    );
    expect(uploadScript).toContain("export ARDUINO_DIRECTORIES_DATA=/tmp/arduino-data-avr");
    expect(uploadScript).toContain("ARDUINO_UPDATER_ENABLE_NOTIFICATION=false");
    expect(uploadScript).toContain("ARDUINO_METRICS_ENABLED=false");
    expect(uploadScript).toContain("/tmp/arduino-data-avr/library_index.json");
    expect(uploadScript).toContain("arduino-cli upload --fqbn 'arduino:avr:uno' -p '/dev/ttyACM0'");
  });

  it.each(["/workspace-demo", "/workspace/blink"])(
    "uses the mounted sketch for both steps in %s",
    (sketchPath) => {
      const target = { projectKey: "project", fqbn: "arduino:avr:uno", sketchPath };
      for (const script of [
        buildCompileScript(target, "/build"),
        buildUploadScript({ ...target, port: "/dev/ttyACM0" }, "/build"),
      ]) {
        expect(script).toContain("ORIGINAL_SKETCH='/workspace" + sketchPath + "'");
      }
    },
  );

  it("parses AVR and ESP32 memory usage summaries from arduino-cli output", () => {
    const avrLog = [
      "Sketch uses 1916 bytes (5%) of program storage space. Maximum is 32256 bytes.",
      "Global variables use 184 bytes (8%) of dynamic memory, leaving 1864 bytes for local variables. Maximum is 2048 bytes.",
    ].join("\n");

    expect(parseArduinoMemoryUsage(avrLog)).toEqual({
      flashUsedBytes: 1916,
      flashMaxBytes: 32256,
      flashPercent: 5,
      ramUsedBytes: 184,
      ramMaxBytes: 2048,
      ramPercent: 8,
    });

    const espLog = `${avrLog}\nSketch uses 291021 bytes (22%) of program storage space. Maximum is 1310720 bytes.\nGlobal variables use 23208 bytes (7%) of dynamic memory, leaving 304472 bytes for local variables. Maximum is 327680 bytes.`;

    expect(parseArduinoMemoryUsage(espLog)).toEqual({
      flashUsedBytes: 291021,
      flashMaxBytes: 1310720,
      flashPercent: 22,
      ramUsedBytes: 23208,
      ramMaxBytes: 327680,
      ramPercent: 7,
    });

    expect(parseArduinoMemoryUsage("Compiling sketch...")).toBeNull();
  });

  it("parses GCC compiler errors and warnings with workspace-relative paths", () => {
    const log = [
      "/workspace/blink-avr/blink-avr.ino:10:3: error: 'LED_PIN' was not declared in this scope",
      "/workspace/blink-avr/helper.h:4: warning: unused variable 'tmp' [-Wunused-variable]",
      "/workspace/blink-avr/blink-avr.ino:10:3: error: 'LED_PIN' was not declared in this scope",
    ].join("\n");

    expect(parseCompilerProblems(log)).toEqual([
      {
        file: "/blink-avr/blink-avr.ino",
        line: 10,
        column: 3,
        severity: "error",
        message: "'LED_PIN' was not declared in this scope",
      },
      {
        file: "/blink-avr/helper.h",
        line: 4,
        column: undefined,
        severity: "warning",
        message: "unused variable 'tmp' [-Wunused-variable]",
      },
    ]);
  });

  it("formats arduino-cli property arguments without backslash-escaping quotes", () => {
    expect(formatArduinoPropertyArg("-DMY_MAGIC=42")).toBe("-DMY_MAGIC=42");
    expect(formatArduinoPropertyArg('-DAPP_TITLE="Hello PIO"')).toBe(`'-DAPP_TITLE="Hello PIO"'`);
    expect(formatArduinoPropertyArg("-DFOO='bar'")).toBe(`"-DFOO='bar'"`);
    expect(formatArduinoPropertyArg(`-DMATH="2'3"`)).toBe(`'-DMATH="2'"'"'3"'`);
  });

  it("generates isolated PlatformIO compile and upload scripts without mutating /workspace", () => {
    expect(buildPathForProject("proj", "arduino:avr:uno", undefined, "/a")).not.toBe(
      buildPathForProject("proj", "arduino:avr:uno", undefined, "/b"),
    );
    expect(stageDirForPlatformIO("proj", "arduino:avr:uno", "uno", "/a")).not.toBe(
      stageDirForPlatformIO("proj", "arduino:avr:uno", "uno", "/b"),
    );
    const buildPath = buildPathForProject("proj:1", "esp32:esp32:esp32", "esp32_dev");
    expect(buildPath).toBe("/var/cache/embed-ide/proj_1-esp32_esp32_esp32-esp32_dev");
    const stageDir = stageDirForPlatformIO("proj:1", "esp32:esp32:esp32", "esp32_dev", "/");

    const compileScript = buildCompileScript(
      {
        projectKey: "proj:1",
        sketchPath: "/",
        fqbn: "esp32:esp32:esp32",
        cpus: 4,
        platformio: {
          envName: "esp32_dev",
          projectDir: "/",
          srcDir: "src",
          includeDir: "include",
          libDir: "lib",
          libdepsDir: ".pio/libdeps",
          libExtraDirs: ["shared_libs"],
          localLibDeps: [
            { path: "vendor/MyLocal", alias: "MyLocal", raw: "MyLocal=symlink://vendor/MyLocal" },
          ],
          cachedLibDirs: ["/var/cache/embed-ide/arduino-libs/AccelStepper-1.64.0"],
          buildFlags: [
            "-DMY_MAGIC=42",
            '-DAPP_TITLE="Hello PIO"',
            "-Iextra_inc",
            "-std=gnu++17",
            "-std=gnu11",
            "-Wl,-Map=out.map",
            "-Lvendor",
            "-lbar",
          ],
          uploadSpeed: 921600,
        },
      },
      buildPath,
    );

    expect(compileScript).toContain(`STAGE_ROOT='${stageDir}'`);
    expect(compileScript).toContain(': > "$STAGE_SKETCH/sketch.ino"');
    expect(compileScript).toContain('ln -sfn "$PIO_SRC_DIR" "$STAGE_SKETCH/src"');
    expect(compileScript).toContain(
      "printf '%s\\n' '[embed-ide] Seeding pre-compiled core cache for esp32:esp32:esp32...'",
    );
    expect(compileScript).toContain("library.properties");
    expect(compileScript).toContain("/workspace/.pio/libdeps/esp32_dev");
    expect(compileScript).toContain("/var/cache/embed-ide/arduino-libs/AccelStepper-1.64.0");
    expect(compileScript).toContain("/workspace/vendor/MyLocal");
    expect(compileScript).toContain(`'-DAPP_TITLE="Hello PIO"'`);
    expect(compileScript).toContain("-I/workspace/extra_inc");
    expect(compileScript).toContain("-std=gnu++17");
    expect(compileScript).toContain("-I/opt/build-cache/esp32_esp32_esp32/pch -fpch-preprocess'");
    expect(compileScript).toContain("-std=gnu11");
    expect(compileScript).toContain("-Wl,-Map=out.map");
    expect(compileScript).toContain("-L/workspace/vendor");
    expect(compileScript).toContain("LD_USER_LIBS='-lbar'");
    expect(compileScript).toContain("recipe.c.combine.pattern=$COMBINE_PATTERN");
    expect(compileScript).toContain("compiler.cpp.extra_flags=");
    expect(compileScript).toContain("compiler.c.extra_flags=");
    expect(compileScript).toContain("compiler.S.extra_flags=");
    expect(compileScript).toContain("compiler.c.elf.extra_flags=");
    expect(compileScript).not.toContain("build.extra_flags=");
    expect(resolveWorkspaceGuestPath("/workspace/app", "../shared")).toBe("/workspace/shared");
    expect(resolveWorkspaceGuestPath("/workspace/app", "../../outside")).toBeNull();
    expect(resolveWorkspaceGuestPath("/workspace", "/etc/passwd")).toBeNull();

    const uploadScript = buildUploadScript(
      {
        projectKey: "proj:1",
        sketchPath: "/",
        fqbn: "esp32:esp32:esp32",
        port: "/dev/ttyACM0",
        platformio: {
          envName: "esp32_dev",
          projectDir: "/",
          srcDir: "src",
          includeDir: "include",
          libDir: "lib",
          uploadSpeed: 921600,
        },
      },
      buildPath,
    );

    expect(uploadScript).toContain(`'${stageDir}/sketch'`);
    expect(uploadScript).toContain(`--upload-property 'upload.speed=921600'`);
    expect(uploadScript).toContain(`--input-dir '${buildPath}'`);
  });

  it("remaps staged PlatformIO compiler diagnostic paths back to real workspace paths", () => {
    const stageDir = stageDirForPlatformIO("proj1", "arduino:avr:uno", "uno");
    const parsedTsv = parseStageRemapTsv(
      [
        `SKETCH_INO\t/workspace/firmware/app_src/sketch.ino`,
        `FILE\t${stageDir}/libs/lib/Foo/src/Foo/api.h\t/workspace/firmware/vendor_libs/Foo/include/Foo/api.h`,
        `PREFIX\t${stageDir}/libs/local/LocalAlias/\t/workspace/shared/LocalPkg/`,
      ].join("\n"),
    );
    expect(parsedTsv.hasRealSketchIno).toBe(true);

    const remap = {
      stageDir,
      projectDir: "/firmware",
      srcDir: "app_src",
      includeDir: "inc",
      libDir: "vendor_libs",
      libdepsDir: ".pio/libdeps",
      envName: "uno",
      libExtraDirs: ["shared_libs"],
      hasRealSketchIno: parsedTsv.hasRealSketchIno,
      stagedFileMap: parsedTsv.stagedFileMap,
    };

    expect(remapCompilerPath(`${stageDir}/sketch/src/main.cpp`, remap)).toBe(
      "/firmware/app_src/main.cpp",
    );
    expect(remapCompilerPath(`${stageDir}/sketch/sketch.ino`, remap)).toBe(
      "/firmware/app_src/sketch.ino",
    );
    expect(remapCompilerPath(`${stageDir}/sketch/Blink.ino`, remap)).toBe(
      "/firmware/app_src/Blink.ino",
    );
    expect(remapCompilerPath(`${stageDir}/libs/0/SrcLib/src/SrcLib.cpp`, remap)).toBe(
      "/firmware/vendor_libs/SrcLib/src/SrcLib.cpp",
    );
    expect(remapCompilerPath(`${stageDir}/libs/lib/Foo/src/Foo/api.h`, remap)).toBe(
      "/firmware/vendor_libs/Foo/include/Foo/api.h",
    );
    expect(
      remapCompilerPath(`${stageDir}/libs/libdeps/AccelStepper/src/AccelStepper.cpp`, remap),
    ).toBe("/firmware/.pio/libdeps/uno/AccelStepper/src/AccelStepper.cpp");
    expect(remapCompilerPath(`${stageDir}/libs/local/LocalAlias/src/mod.cpp`, remap)).toBe(
      "/shared/LocalPkg/src/mod.cpp",
    );
    expect(remapCompilerPath(`${stageDir}/libs/extra-0/ExtraLib/ExtraLib.cpp`, remap)).toBe(
      "/firmware/shared_libs/ExtraLib/ExtraLib.cpp",
    );
    expect(
      remapCompilerPath(`${stageDir}/libs/workspace-libraries/WsLib/src/WsLib.cpp`, remap),
    ).toBe("/libraries/WsLib/src/WsLib.cpp");
    expect(remapCompilerPath(`${stageDir}/libs/1/ExtraLib/ExtraLib.cpp`, remap)).toBe(
      "/firmware/shared_libs/ExtraLib/ExtraLib.cpp",
    );
    expect(remapCompilerPath("/workspace/firmware/app_src/../inc/config.h", remap)).toBe(
      "/firmware/inc/config.h",
    );
    expect(remapCompilerPath("/tmp/embed-ide-pio/any_slug/sketch/src/main.cpp")).toBe(
      "/src/main.cpp",
    );
    expect(remapCompilerPath("/tmp/embed-ide-pio/any_slug/libs/0/FlatLib/FlatLib.cpp")).toBe(
      "/lib/FlatLib/FlatLib.cpp",
    );

    const log = [
      `${stageDir}/sketch/src/main.cpp:12:5: error: 'UNKNOWN_MACRO' was not declared in this scope`,
      `/workspace/firmware/inc/config.h:3:2: warning: #warning "check config" [-Wcpp]`,
      `${stageDir}/libs/0/SrcLib/src/SrcLib.cpp:8:1: error: expected ';' before '}' token`,
    ].join("\n");

    expect(parseCompilerProblems(log, remap)).toEqual([
      {
        file: "/firmware/app_src/main.cpp",
        line: 12,
        column: 5,
        severity: "error",
        message: "'UNKNOWN_MACRO' was not declared in this scope",
      },
      {
        file: "/firmware/inc/config.h",
        line: 3,
        column: 2,
        severity: "warning",
        message: '#warning "check config" [-Wcpp]',
      },
      {
        file: "/firmware/vendor_libs/SrcLib/src/SrcLib.cpp",
        line: 8,
        column: 1,
        severity: "error",
        message: "expected ';' before '}' token",
      },
    ]);
  });

  it("reuses a successful build until its script, its files or its output change", async () => {
    let files = "a";
    let filesAfterCache: string | undefined;
    let output = 0;
    let exitCode = 0;
    const spawn = vi.fn(async () => ({
      stdout: new Blob(["Sketch uses 924 bytes"]).stream(),
      stderr: new Blob([]).stream(),
      kill: vi.fn(),
      ended: Promise.resolve({ type: "exit", code: exitCode }),
    }));
    const exec = vi.fn(async (_cmd: string, args: string[]) => {
      if (args[1]!.startsWith("find /workspace")) return { exitCode: 0, stdout: files };
      if (args[1]!.startsWith("sleep")) return { exitCode: 0, stdout: filesAfterCache ?? files };
      return { exitCode: output, stdout: "" };
    });
    const vm = { spawn, exec } as unknown as KernelHandle;
    const adapter = new ArduinoCliAdapter();
    const compile = async (cpus = 1) => {
      let log = "";
      const { exitCode } = await adapter.compile(vm, {
        projectKey: "proj",
        sketchPath: "/blink",
        fqbn: "arduino:avr:uno",
        cpus,
        onLog: (chunk) => (log += chunk),
      });
      return { exitCode, log, builds: spawn.mock.calls.length };
    };

    exitCode = 1;
    expect(await compile()).toMatchObject({ exitCode: 1, builds: 1 });
    exitCode = 0;
    expect(await compile()).toMatchObject({ exitCode: 0, builds: 2 });
    const reused = await compile();
    expect(reused).toMatchObject({ exitCode: 0, builds: 2 });
    expect(reused.log).toContain("Sketch uses 924 bytes[embed-ide] Nothing changed");

    files = "b";
    expect(await compile()).toMatchObject({ builds: 3 });
    expect(await compile(2)).toMatchObject({ builds: 4 });
    output = 1;
    expect(await compile(2)).toMatchObject({ builds: 5 });
    output = 0;
    // An edit that the VM's file cache hides from the first look.
    filesAfterCache = "c";
    expect(await compile(2)).toMatchObject({ builds: 6 });
    files = "c";
    expect(await compile(2)).toMatchObject({ builds: 6 });
  });

  it("seeds a core from the build cache only for builds with default compile flags", () => {
    const script = (buildFlags: string[]) =>
      buildCompileScript(
        {
          projectKey: "proj",
          sketchPath: "/fw",
          fqbn: "esp32:esp32:esp32s3",
          platformio: {
            envName: "s3",
            projectDir: "/fw",
            srcDir: "src",
            includeDir: "include",
            libDir: "lib",
            buildFlags,
          },
        },
        "/build",
      );
    const cachedCore = "/opt/build-cache/esp32_esp32_esp32s3/core";
    expect(script(["-Ivendor", "-Wall"])).toContain(cachedCore);
    expect(script(["-DARDUINO_USB_CDC_ON_BOOT=1"])).not.toContain(cachedCore);
  });

  it("always builds a project that compiles files from node_modules", async () => {
    const spawn = vi.fn(async () => ({
      stdout: new Blob([]).stream(),
      stderr: new Blob([]).stream(),
      kill: vi.fn(),
      ended: Promise.resolve({ type: "exit", code: 0 }),
    }));
    const vm = {
      spawn,
      exec: vi.fn(async () => ({ exitCode: 0, stdout: "same" })),
    } as unknown as KernelHandle;
    const adapter = new ArduinoCliAdapter();
    const compile = (buildFlags: string[]) =>
      adapter.compile(vm, {
        projectKey: "proj",
        sketchPath: "/fw",
        fqbn: "arduino:avr:uno",
        platformio: {
          envName: "uno",
          projectDir: "/fw",
          srcDir: "src",
          includeDir: "include",
          libDir: "lib",
          buildFlags,
        },
      });

    await compile(["-Ivendor/driver"]);
    await compile(["-Ivendor/driver"]);
    expect(spawn).toHaveBeenCalledTimes(1);
    await compile(["-Inode_modules/driver"]);
    await compile(["-Inode_modules/driver"]);
    expect(spawn).toHaveBeenCalledTimes(3);
  });

  it("aborts compile mid-execution and kills the spawned bash process", async () => {
    const controller = new AbortController();
    let resolveEnded!: (end: { type: "exit"; code: number } | { type: "closed" }) => void;
    let closeStdout!: () => void;
    let closeStderr!: () => void;

    const killMock = vi.fn(() => {
      closeStdout?.();
      closeStderr?.();
      resolveEnded({ type: "closed" });
    });

    const proc = {
      pid: 77,
      exitCode: null,
      version: 1,
      features: 0,
      stdin: new WritableStream(),
      stdout: new ReadableStream<Uint8Array>({
        start(c) {
          closeStdout = () => c.close();
        },
      }),
      stderr: new ReadableStream<Uint8Array>({
        start(c) {
          closeStderr = () => c.close();
        },
      }),
      kill: killMock,
      close: vi.fn(async () => {}),
      ended: new Promise<{ type: "exit"; code: number } | { type: "closed" }>((resolve) => {
        resolveEnded = resolve;
      }),
    };

    const vm = {
      spawn: vi.fn(async () => proc),
      exec: vi.fn(async () => ({ exitCode: 0, stdout: "files" })),
    } as unknown as KernelHandle;

    const adapter = new ArduinoCliAdapter();
    const compilePromise = adapter.compile(vm, {
      projectKey: "proj",
      sketchPath: "/sketch.ino",
      fqbn: "arduino:avr:uno",
      signal: controller.signal,
    });

    await vi.waitFor(() => {
      expect(vm.spawn).toHaveBeenCalledTimes(1);
    });

    controller.abort();

    await expect(compilePromise).rejects.toSatisfy(isBuildAbortError);
    expect(killMock).toHaveBeenCalledWith("SIGTERM");
    // Only the look at the workspace before the build.
    expect(vm.exec).toHaveBeenCalledTimes(1);
  });

  it("identifies Uno/Nano non-LTO targets and AVR flash overflow errors", () => {
    expect(isAvrNoLtoFqbn("arduino:avr:uno")).toBe(true);
    expect(isAvrNoLtoFqbn("arduino:avr:nano")).toBe(true);
    expect(isAvrNoLtoFqbn("arduino:avr:nano:cpu=atmega328old")).toBe(true);
    expect(isAvrNoLtoFqbn("arduino:avr:mega")).toBe(false);
    expect(isAvrNoLtoFqbn("esp32:esp32:esp32")).toBe(false);

    expect(isAvrFlashOverflow("Sketch too big; see https://support.arduino.cc/")).toBe(true);
    expect(isAvrFlashOverflow("region `text' overflowed by 412 bytes")).toBe(true);
    expect(isAvrFlashOverflow("section `.text' will not fit in region `text'")).toBe(true);
    expect(isAvrFlashOverflow("error: expected ';' before '}' token")).toBe(false);
  });

  it("retries with LTO on flash overflow only, and reuses the result", async () => {
    const scripts: string[] = [];
    const responses: Array<{ code: number; stderr?: string }> = [
      { code: 1, stderr: "region `text' overflowed by 256 bytes\n" },
      { code: 0 },
      { code: 1, stderr: "sketch.ino:1:1: error: expected ';'\n" },
    ];

    const makeStream = (text?: string) =>
      new ReadableStream<Uint8Array>({
        start(c) {
          if (text) c.enqueue(new TextEncoder().encode(text));
          c.close();
        },
      });

    const vm = {
      spawn: vi.fn(async (_cmd: string, args: string[]) => {
        scripts.push(args[1] ?? "");
        const next = responses.shift() ?? { code: 0 };
        return {
          pid: 1,
          exitCode: next.code,
          version: 1,
          features: 0,
          stdin: new WritableStream(),
          stdout: makeStream(),
          stderr: makeStream(next.stderr),
          kill: vi.fn(),
          close: vi.fn(async () => {}),
          ended: Promise.resolve({ type: "exit" as const, code: next.code }),
        };
      }),
      exec: vi.fn(async () => ({ exitCode: 0, stdout: "files" })),
    } as unknown as KernelHandle;

    const adapter = new ArduinoCliAdapter();

    const logs: string[] = [];
    const big = {
      projectKey: "proj",
      sketchPath: "/big-sketch",
      fqbn: "arduino:avr:nano",
      onLog: (chunk: string) => logs.push(chunk),
    };
    expect((await adapter.compile(vm, big)).exitCode).toBe(0);
    expect(scripts).toHaveLength(2);
    expect(scripts[0]).toContain("--build-property 'compiler.c.elf.flags=");
    expect(scripts[1]).not.toContain("--build-property");
    expect(logs.join("")).toContain("retrying with LTO");

    expect((await adapter.compile(vm, big)).exitCode).toBe(0);
    expect(scripts).toHaveLength(2);

    const syntaxErr = await adapter.compile(vm, {
      projectKey: "proj",
      sketchPath: "/broken",
      fqbn: "arduino:avr:uno",
    });
    expect(syntaxErr.exitCode).toBe(1);
    expect(scripts).toHaveLength(3);
  });

  it("treats saving the non-LTO core as best-effort without hiding compiler failures", () => {
    const root = mkdtempSync(path.join(tmpdir(), "embed-ide-core-save-"));
    try {
      const buildPath = "/var/cache/embed-ide/proj-nano";
      const script = buildCompileScript(
        { projectKey: "proj", sketchPath: "/blink", fqbn: "arduino:avr:nano" },
        buildPath,
      ).replace(/\/(?:opt\/toolchains|var\/cache|workspace|tmp)(?=\/)/g, (dir) => root + dir);
      const cacheRoot = path.join(root, "var/cache/embed-ide/core-cache-nolto");
      const cli = path.join(root, "opt/toolchains/bin/arduino-cli");
      mkdirSync(path.dirname(cli), { recursive: true });
      mkdirSync(path.join(root, "workspace/blink"), { recursive: true });
      mkdirSync(path.join(root, "tmp"));
      mkdirSync(path.dirname(cacheRoot), { recursive: true });
      writeFileSync(path.join(root, "workspace/blink/blink.ino"), "");
      writeFileSync(
        cli,
        `#!/bin/sh\nmkdir -p '${root}${buildPath}/core'\n: > '${root}${buildPath}/core/core.a'\nexit "$FAKE_CLI_EXIT"\n`,
      );
      chmodSync(cli, 0o755);
      const run = (cliExit: number) =>
        spawnSync("bash", ["-c", script], {
          env: { ...process.env, FAKE_CLI_EXIT: String(cliExit) },
          encoding: "utf8",
        });

      // A regular file where the cache directory belongs makes mkdir fail.
      writeFileSync(cacheRoot, "");
      const unsaved = run(0);
      expect(unsaved.stderr).toContain("mkdir");
      expect(unsaved.status).toBe(0);
      expect(run(3).status).toBe(3);

      rmSync(cacheRoot);
      expect(run(0).status).toBe(0);
      expect(existsSync(path.join(cacheRoot, "arduino_avr_nano/core/core.a"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
