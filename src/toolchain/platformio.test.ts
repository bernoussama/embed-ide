import { describe, expect, it } from "vite-plus/test";
import type { WorkspaceEntry } from "../fs/workspace.ts";
import {
  analyzePlatformIOEnvironment,
  collectLocalLibraryNames,
  inferPlatformIOConfigPath,
  mapPlatformIOBoardToFqbn,
  parsePlatformIOIni,
  selectInitialWorkspaceFile,
  tokenizeBuildFlags,
} from "./platformio.ts";

describe("PlatformIO parser, inheritance, and interpolation", () => {
  it("parses [platformio] settings and normalizes relative project dirs", () => {
    const ini = `\uFEFF
[platformio]
default_envs = esp32_prod, uno_dev
src_dir = ./firmware\\src/
include_dir = ./firmware/include/
lib_dir = ./vendor/libs/
libdeps_dir = ./.pio/custom_libdeps/
`;
    const project = parsePlatformIOIni(ini, "/app/platformio.ini");
    expect(project.configPath).toBe("/app/platformio.ini");
    expect(project.projectDir).toBe("/app");
    expect(project.platformio).toEqual({
      defaultEnvs: ["esp32_prod", "uno_dev"],
      srcDir: "firmware/src",
      includeDir: "firmware/include",
      libDir: "vendor/libs",
      libdepsDir: ".pio/custom_libdeps",
    });
    expect(project.defaultEnvName).toBeNull();
    expect(project.parseDiagnostics.some((d) => d.code === "missing-env")).toBe(true);
  });

  it("rejects parent-traversal paths in [platformio] and falls back with warnings", () => {
    const ini = `
[platformio]
default_envs = missing_env
src_dir = ../outside
include_dir = /
lib_dir = a/../..

[env:uno]
platform = atmelavr
board = uno
framework = arduino
`;
    const project = parsePlatformIOIni(ini);
    expect(project.platformio.srcDir).toBe("src");
    expect(project.platformio.includeDir).toBe("include");
    expect(project.platformio.libDir).toBe("lib");
    expect(project.defaultEnvName).toBe("uno");
    const invalidCodes = project.parseDiagnostics.filter((d) => d.code === "invalid-config");
    expect(invalidCodes.length).toBe(4);
  });

  it("parses [env:*] fields, comments, multiline build_flags, and git #tag lib_deps", () => {
    const ini = `
; Full line semicolon comment
# Full line hash comment
[platformio]
default_envs = esp32

[env:esp32]
platform = espressif32
board = esp32dev ; inline comment
framework = arduino # another inline comment
monitor_speed = 921600
upload_speed = 460800
build_flags =
  -DDEBUG_LEVEL=3 ; trailing flag comment
  '-DAPP_TITLE="Hello PIO"'
  -DVER=\\"1.2.3\\"
  -DFOO=\\"a\\ b\\"
  -std=gnu++17
lib_deps =
  bblanchon/ArduinoJson @ ^7.0.0
  MyHelper=https://github.com/example/MyHelper.git#v1.2.3
  WiFi
lib_extra_dirs =
  shared_libs
  ../common_libs/ ; comment after comma-free item
`;

    const project = parsePlatformIOIni(ini, "/app/platformio.ini");
    expect(project.defaultEnvName).toBe("esp32");
    expect(project.environments).toHaveLength(1);
    const env = project.environments[0]!;
    expect(env).toMatchObject({
      name: "esp32",
      platform: "espressif32",
      board: "esp32dev",
      frameworks: ["arduino"],
      monitorSpeed: 921600,
      uploadSpeed: 460800,
      libExtraDirs: ["shared_libs", "../common_libs"],
    });
    expect(env.buildFlags).toEqual([
      "-DDEBUG_LEVEL=3",
      '-DAPP_TITLE="Hello PIO"',
      '-DVER="1.2.3"',
      '-DFOO="a b"',
      "-std=gnu++17",
    ]);
    expect(env.libDeps).toEqual([
      "bblanchon/ArduinoJson @ ^7.0.0",
      "MyHelper=https://github.com/example/MyHelper.git#v1.2.3",
      "WiFi",
    ]);
  });

  it("resolves [env] shared base, multi-level extends, ${...} interpolation, and cycle safety", () => {
    const ini = `
[platformio]
default_envs = target
src_dir = app_src

[common_base]
monitor_speed = 115200
build_flags = -DCOMMON_BASE=1
board_build.mcu = esp32s3

[common_wifi]
extends = common_base
lib_deps = WiFi, WebServer

[env]
framework = arduino
build_flags = -DBASE_ENV=1
board = esp32-s3-devkitc-1

[env:base]
lib_deps = Wire

[env:target]
extends = common_wifi
platform = espressif32
monitor_speed = \${common_base.monitor_speed}
upload_speed = 921600
build_flags =
  \${env.build_flags}
  \${common_base.build_flags}
  -DTARGET_BOARD=\${this.board}
  -DSRC_DIR=\${platformio.src_dir}
  -DMCU=\${common_base.board_build.mcu}
  -DCI=\${sysenv.CI}
lib_deps =
  \${env:base.lib_deps}
  \${common_wifi.lib_deps}

[cycle_a]
extends = cycle_b
foo = \${this.foo}

[cycle_b]
extends = cycle_a

[env:cyclic]
extends = cycle_a
platform = atmelavr
board = uno
framework = arduino
build_flags = -DSELF=\${this.build_flags}
`;

    const project = parsePlatformIOIni(ini);
    const target = project.environments.find((e) => e.name === "target")!;
    expect(target.frameworks).toEqual(["arduino"]);
    expect(target.board).toBe("esp32-s3-devkitc-1");
    expect(target.monitorSpeed).toBe(115200);
    expect(target.uploadSpeed).toBe(921600);
    expect(target.buildFlags).toEqual([
      "-DBASE_ENV=1",
      "-DCOMMON_BASE=1",
      "-DTARGET_BOARD=esp32-s3-devkitc-1",
      "-DSRC_DIR=app_src",
      "-DMCU=esp32s3",
      "-DCI=",
    ]);
    expect(target.libDeps).toEqual(["Wire", "WiFi", "WebServer"]);

    const cyclic = project.environments.find((e) => e.name === "cyclic")!;
    expect(cyclic.rawOptions.foo).toBe("${this.foo}");
    expect(cyclic.buildFlags).toEqual(["-DSELF=${this.build_flags}"]);
  });

  it("tokenizes complex build_flags reliably", () => {
    expect(
      tokenizeBuildFlags(
        `-O2 '-DWIFI_SSID="My Network"' -DNUM=42 -DMESSAGE=\\"Hi\\ There\\" -I"include/my headers"`,
      ),
    ).toEqual([
      "-O2",
      '-DWIFI_SSID="My Network"',
      "-DNUM=42",
      '-DMESSAGE="Hi There"',
      "-Iinclude/my headers",
    ]);
  });
});

describe("PlatformIO board mapping and diagnostics", () => {
  it("maps AVR and ESP32 PlatformIO boards to installed FQBNs and tracks isPreset", () => {
    const cases: Array<{
      board: string;
      platform?: string;
      fqbn: string | null;
      isPreset: boolean;
      exact?: boolean;
    }> = [
      { board: "uno", platform: "atmelavr", fqbn: "arduino:avr:uno", isPreset: true },
      { board: "nanoatmega328new", platform: "atmelavr", fqbn: "arduino:avr:nano", isPreset: true },
      {
        board: "nanoatmega328",
        platform: "atmelavr",
        fqbn: "arduino:avr:nano:cpu=atmega328old",
        isPreset: false,
      },
      { board: "megaatmega2560", platform: "atmelavr", fqbn: "arduino:avr:mega", isPreset: false },
      { board: "leonardo", platform: "atmelavr", fqbn: "arduino:avr:leonardo", isPreset: false },
      {
        board: "pro8MHzatmega328",
        platform: "atmelavr",
        fqbn: "arduino:avr:pro:cpu=8MHzatmega328",
        isPreset: false,
      },
      { board: "esp32dev", platform: "espressif32", fqbn: "esp32:esp32:esp32", isPreset: true },
      {
        board: "esp32doit-devkit-v1",
        platform: "espressif32",
        fqbn: "esp32:esp32:esp32doit-devkit-v1",
        isPreset: false,
      },
      {
        board: "nodemcu-32s",
        platform: "espressif32",
        fqbn: "esp32:esp32:nodemcu-32s",
        isPreset: false,
      },
      {
        board: "esp32-s3-devkitc-1",
        platform: "espressif32",
        fqbn: "esp32:esp32:esp32s3",
        isPreset: true,
      },
      {
        board: "esp32-c3-devkitm-1",
        platform: "espressif32",
        fqbn: "esp32:esp32:esp32c3",
        isPreset: true,
      },
      {
        board: "seeed_xiao_esp32c3",
        platform: "espressif32",
        fqbn: "esp32:esp32:XIAO_ESP32C3",
        isPreset: false,
      },
      {
        board: "seeed_xiao_esp32s3",
        platform: "espressif32",
        fqbn: "esp32:esp32:XIAO_ESP32S3",
        isPreset: false,
      },
      { board: "lolin_d32", platform: "espressif32", fqbn: "esp32:esp32:d32", isPreset: false },
      { board: "esp32cam", platform: "espressif32", fqbn: "esp32:esp32:esp32cam", isPreset: false },
    ];

    for (const c of cases) {
      const mapped = mapPlatformIOBoardToFqbn(c.board, c.platform);
      expect(mapped.fqbn).toBe(c.fqbn);
      expect(mapped.isPreset).toBe(c.isPreset);
      expect(mapped.exact).toBe(c.exact ?? true);
    }
  });

  it("handles unknown board fallback heuristics, pruned ESP32 SoCs, and unsupported platforms", () => {
    const customS3 = mapPlatformIOBoardToFqbn("acme_esp32s3_custom", "espressif32");
    expect(customS3).toMatchObject({
      fqbn: "esp32:esp32:esp32s3",
      family: "esp32",
      exact: false,
      isPreset: true,
    });

    const customAvrMega = mapPlatformIOBoardToFqbn("custom_mega2560_board", "atmelavr");
    expect(customAvrMega).toMatchObject({
      fqbn: "arduino:avr:mega",
      family: "avr",
      exact: false,
    });

    for (const prunedBoard of [
      "lolin_s2_mini",
      "esp32-c6-devkitm-1",
      "esp32-h2-devkitm-1",
      "esp32-p4-evboard",
    ]) {
      const res = mapPlatformIOBoardToFqbn(prunedBoard, "espressif32");
      expect(res.fqbn).toBeNull();
      expect(res.family).toBe("esp32");
      expect(res.reason).toContain("esp32, esp32s3, esp32c3");
    }

    for (const unsupportedPlatform of ["ststm32", "espressif8266"]) {
      const res = mapPlatformIOBoardToFqbn("bluepill_f103c8", unsupportedPlatform);
      expect(res.fqbn).toBeNull();
      expect(res.family).toBeNull();
      expect(res.reason).toContain("not installed");
    }
  });

  it("emits clear diagnostics for non-Arduino frameworks, missing framework, and external lib_deps", () => {
    const parsed = parsePlatformIOIni(`
[env:idf]
platform = espressif32
board = esp32dev
framework = espidf

[env:hybrid]
platform = espressif32
board = esp32dev
framework = arduino, espidf

[env:no_fw]
platform = atmelavr
board = uno

[env:libs]
platform = espressif32
board = esp32dev
framework = arduino
lib_deps =
  Wire
  SPI
  WiFi
  BLE
  MyVendoredLib
  file://local_pkg
  bblanchon/ArduinoJson @ ^7.0.0
  https://github.com/me/MissingLib.git#v2.0
`);

    const idf = analyzePlatformIOEnvironment(parsed.environments[0]!);
    expect(idf.isArduinoFramework).toBe(false);
    expect(idf.canCompileOffline).toBe(false);
    expect(
      idf.diagnostics.some((d) => d.code === "unsupported-framework" && d.severity === "error"),
    ).toBe(true);

    const hybrid = analyzePlatformIOEnvironment(parsed.environments[1]!);
    expect(hybrid.isArduinoFramework).toBe(false);
    expect(hybrid.canCompileOffline).toBe(false);
    expect(hybrid.diagnostics.some((d) => d.code === "unsupported-framework")).toBe(true);

    const noFw = analyzePlatformIOEnvironment(parsed.environments[2]!);
    expect(noFw.isArduinoFramework).toBe(true);
    expect(noFw.canCompileOffline).toBe(true);
    expect(
      noFw.diagnostics.some((d) => d.code === "missing-framework" && d.severity === "warning"),
    ).toBe(true);

    const libs = analyzePlatformIOEnvironment(parsed.environments[3]!, {
      localLibraryNames: ["MyVendoredLib"],
      installedLibdepNames: ["SomeAlreadyInstalled"],
    });
    expect(libs.canCompileOffline).toBe(true);
    expect(libs.externalLibDeps).toEqual([
      "bblanchon/ArduinoJson @ ^7.0.0",
      "https://github.com/me/MissingLib.git#v2.0",
    ]);
    const libInfo = libs.diagnostics.find((d) => d.code === "external-lib-deps");
    expect(libInfo?.severity).toBe("info");
    expect(libInfo?.message).toContain("ArduinoJson");
    expect(libInfo?.message).toContain("MissingLib");
  });

  it("handles equal INI indentation, diagnoses missing extends and interpolation, validates workspace bounds, and blocks unknown ESP32 MCUs", () => {
    const indented = parsePlatformIOIni(`
[env:indented]
  platform = atmelavr
  board = uno
  framework = arduino
  build_flags =
    -DA=1
    -DB=2
  monitor_speed = 57600
`);
    const indentedEnv = indented.environments[0]!;
    expect(indentedEnv.platform).toBe("atmelavr");
    expect(indentedEnv.board).toBe("uno");
    expect(indentedEnv.frameworks).toEqual(["arduino"]);
    expect(indentedEnv.buildFlags).toEqual(["-DA=1", "-DB=2"]);
    expect(indentedEnv.monitorSpeed).toBe(57600);

    const broken = parsePlatformIOIni(
      `
[env:broken]
extends = nonexistent_base
platform = atmelavr
board = uno
framework = arduino
monitor_speed = \${missing.baud}
build_flags = -DMISSING=\${no_sec.val} -DENV=\${sysenv.FOO}
build_src_filter = +<*> -<tests/>
lib_deps =
  AliasLib = symlink://../shared/AliasLib
  OutsideLib = file://../../outside
lib_extra_dirs =
  vendor
  /etc/secret_libs
  ../../outside_libs
`,
      "/app/platformio.ini",
    );
    const brokenEnv = broken.environments[0]!;
    expect(brokenEnv.buildSrcFilter).toEqual(["+<*>", "-<tests/>"]);
    expect(brokenEnv.localLibDeps).toEqual([
      {
        path: "../shared/AliasLib",
        alias: "AliasLib",
        raw: "AliasLib = symlink://../shared/AliasLib",
      },
    ]);
    expect(brokenEnv.libExtraDirs).toEqual(["vendor"]);
    expect(
      brokenEnv.envDiagnostics.some((d) => d.code === "missing-extends" && d.severity === "error"),
    ).toBe(true);
    expect(
      brokenEnv.envDiagnostics.some(
        (d) => d.code === "unresolved-interpolation" && d.severity === "error",
      ),
    ).toBe(true);
    expect(
      brokenEnv.envDiagnostics.some((d) => d.code === "invalid-lib-path" && d.severity === "error"),
    ).toBe(true);
    const analysis = analyzePlatformIOEnvironment(brokenEnv);
    expect(analysis.canCompileOffline).toBe(false);

    // Pruned S2 variant (lolin_s2_pico) and completely unknown ESP32 board must not silently fall back
    const s2Pico = mapPlatformIOBoardToFqbn("lolin_s2_pico", "espressif32");
    expect(s2Pico.fqbn).toBeNull();
    expect(s2Pico.family).toBe("esp32");

    const mysteryEsp = mapPlatformIOBoardToFqbn("mystery_custom_board", "espressif32");
    expect(mysteryEsp.fqbn).toBeNull();
    expect(mysteryEsp.family).toBe("esp32");
    expect(mysteryEsp.reason).toContain("Unknown ESP32 board");
  });
});

describe("PlatformIO workspace discovery helpers", () => {
  const sampleTree: WorkspaceEntry[] = [
    { path: "/README.md", name: "README.md", type: "file" },
    { path: "/platformio.ini", name: "platformio.ini", type: "file" },
    {
      path: "/lib",
      name: "lib",
      type: "dir",
      children: [
        {
          path: "/lib/Foo",
          name: "Foo",
          type: "dir",
          children: [
            {
              path: "/lib/Foo/examples",
              name: "examples",
              type: "dir",
              children: [
                {
                  path: "/lib/Foo/examples/demo",
                  name: "demo",
                  type: "dir",
                  children: [
                    { path: "/lib/Foo/examples/demo/demo.ino", name: "demo.ino", type: "file" },
                  ],
                },
              ],
            },
          ],
        },
        { path: "/lib/.hidden", name: ".hidden", type: "dir", children: [] },
      ],
    },
    {
      path: "/shared_libs",
      name: "shared_libs",
      type: "dir",
      children: [{ path: "/shared_libs/ExtraLib", name: "ExtraLib", type: "dir", children: [] }],
    },
    {
      path: "/src",
      name: "src",
      type: "dir",
      children: [
        { path: "/src/helper.cpp", name: "helper.cpp", type: "file" },
        { path: "/src/main.cpp", name: "main.cpp", type: "file" },
      ],
    },
  ];

  it("prefers src/main.cpp over nested library example .ino files", () => {
    const pio = parsePlatformIOIni(
      "[env:uno]\nplatform = atmelavr\nboard = uno\nframework = arduino\n",
    );
    expect(inferPlatformIOConfigPath(null, sampleTree)).toBe("/platformio.ini");
    expect(inferPlatformIOConfigPath("/src/main.cpp", sampleTree)).toBe("/platformio.ini");
    expect(selectInitialWorkspaceFile(sampleTree, pio)).toBe("/src/main.cpp");
    expect([...collectLocalLibraryNames(sampleTree, "/", "lib", ["shared_libs"])].sort()).toEqual([
      "ExtraLib",
      "Foo",
    ]);
  });

  it("scopes nested platformio.ini in multi-project workspaces", () => {
    const multiTree: WorkspaceEntry[] = [
      {
        path: "/blink-avr",
        name: "blink-avr",
        type: "dir",
        children: [{ path: "/blink-avr/blink-avr.ino", name: "blink-avr.ino", type: "file" }],
      },
      {
        path: "/pio-sensor",
        name: "pio-sensor",
        type: "dir",
        children: [
          { path: "/pio-sensor/platformio.ini", name: "platformio.ini", type: "file" },
          {
            path: "/pio-sensor/src",
            name: "src",
            type: "dir",
            children: [{ path: "/pio-sensor/src/main.cpp", name: "main.cpp", type: "file" }],
          },
        ],
      },
    ];

    expect(inferPlatformIOConfigPath("/blink-avr/blink-avr.ino", multiTree)).toBeNull();
    expect(inferPlatformIOConfigPath("/pio-sensor/src/main.cpp", multiTree)).toBe(
      "/pio-sensor/platformio.ini",
    );
    expect(inferPlatformIOConfigPath(null, multiTree)).toBeNull();
  });
});
