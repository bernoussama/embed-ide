import type { WorkspaceEntry } from "../fs/workspace.ts";
import { BOARD_PRESETS } from "./arduino-cli.ts";

export type PlatformIODiagnosticSeverity = "error" | "warning" | "info";

export type PlatformIODiagnosticCode =
  | "unsupported-framework"
  | "missing-framework"
  | "unsupported-platform"
  | "unsupported-board"
  | "approximate-board"
  | "external-lib-deps"
  | "missing-env"
  | "invalid-config";

export interface PlatformIODiagnostic {
  severity: PlatformIODiagnosticSeverity;
  code: PlatformIODiagnosticCode;
  message: string;
  envName?: string;
}

export interface PlatformIOGlobalConfig {
  defaultEnvs: string[];
  srcDir: string;
  includeDir: string;
  libDir: string;
}

export interface PlatformIOEnvironment {
  name: string;
  platform?: string;
  board?: string;
  frameworks: string[];
  monitorSpeed?: number;
  uploadSpeed?: number;
  buildFlags: string[];
  libDeps: string[];
  libExtraDirs: string[];
  rawOptions: Record<string, string>;
}

export interface PlatformIOProject {
  configPath: string;
  projectDir: string;
  platformio: PlatformIOGlobalConfig;
  environments: PlatformIOEnvironment[];
  defaultEnvName: string | null;
  parseDiagnostics: PlatformIODiagnostic[];
}

export interface PlatformIOBoardMapping {
  fqbn: string | null;
  label: string;
  family: "avr" | "esp32" | null;
  exact: boolean;
  isPreset: boolean;
  reason?: string;
}

export interface PlatformIOEnvAnalysis {
  env: PlatformIOEnvironment;
  boardMapping: PlatformIOBoardMapping;
  isArduinoFramework: boolean;
  canCompileOffline: boolean;
  externalLibDeps: string[];
  diagnostics: PlatformIODiagnostic[];
}

const PRESET_FQBN_SET = new Set(BOARD_PRESETS.map((preset) => preset.fqbn));

interface KnownBoardSpec {
  fqbn: string;
  label: string;
  family: "avr" | "esp32";
  exact?: boolean;
  reason?: string;
}

const KNOWN_PLATFORMIO_BOARDS: Record<string, KnownBoardSpec> = {
  // Arduino AVR boards (verified against arduino:avr@1.8.8 boards.txt)
  uno: { fqbn: "arduino:avr:uno", label: "Arduino Uno", family: "avr" },
  uno_mini: { fqbn: "arduino:avr:unomini", label: "Arduino Uno Mini", family: "avr" },
  uno_wifi: { fqbn: "arduino:avr:unowifi", label: "Arduino Uno WiFi", family: "avr" },
  nanoatmega328new: {
    fqbn: "arduino:avr:nano",
    label: "Arduino Nano (ATmega328P)",
    family: "avr",
  },
  nano: {
    fqbn: "arduino:avr:nano",
    label: "Arduino Nano (ATmega328P)",
    family: "avr",
  },
  nanoatmega328: {
    fqbn: "arduino:avr:nano:cpu=atmega328old",
    label: "Arduino Nano (ATmega328P Old Bootloader)",
    family: "avr",
  },
  nanoatmega168: {
    fqbn: "arduino:avr:nano:cpu=atmega168",
    label: "Arduino Nano (ATmega168)",
    family: "avr",
  },
  megaatmega2560: {
    fqbn: "arduino:avr:mega",
    label: "Arduino Mega 2560",
    family: "avr",
  },
  megaatmega1280: {
    fqbn: "arduino:avr:mega:cpu=atmega1280",
    label: "Arduino Mega 1280",
    family: "avr",
  },
  megaadk: {
    fqbn: "arduino:avr:megaADK",
    label: "Arduino Mega ADK",
    family: "avr",
  },
  leonardo: {
    fqbn: "arduino:avr:leonardo",
    label: "Arduino Leonardo",
    family: "avr",
  },
  leonardoeth: {
    fqbn: "arduino:avr:leonardoeth",
    label: "Arduino Leonardo ETH",
    family: "avr",
  },
  micro: { fqbn: "arduino:avr:micro", label: "Arduino Micro", family: "avr" },
  pro16mhzatmega328: {
    fqbn: "arduino:avr:pro:cpu=16MHzatmega328",
    label: "Arduino Pro Mini 5V/16MHz",
    family: "avr",
  },
  pro8mhzatmega328: {
    fqbn: "arduino:avr:pro:cpu=8MHzatmega328",
    label: "Arduino Pro Mini 3.3V/8MHz",
    family: "avr",
  },
  pro16mhzatmega168: {
    fqbn: "arduino:avr:pro:cpu=16MHzatmega168",
    label: "Arduino Pro Mini ATmega168 16MHz",
    family: "avr",
  },
  pro8mhzatmega168: {
    fqbn: "arduino:avr:pro:cpu=8MHzatmega168",
    label: "Arduino Pro Mini ATmega168 8MHz",
    family: "avr",
  },
  diecimilaatmega328: {
    fqbn: "arduino:avr:diecimila:cpu=atmega328",
    label: "Arduino Duemilanove/Diecimila (ATmega328P)",
    family: "avr",
  },
  diecimilaatmega168: {
    fqbn: "arduino:avr:diecimila:cpu=atmega168",
    label: "Arduino Diecimila (ATmega168)",
    family: "avr",
  },
  miniatmega328: {
    fqbn: "arduino:avr:mini:cpu=atmega328",
    label: "Arduino Mini (ATmega328P)",
    family: "avr",
  },
  miniatmega168: {
    fqbn: "arduino:avr:mini:cpu=atmega168",
    label: "Arduino Mini (ATmega168)",
    family: "avr",
  },
  yun: { fqbn: "arduino:avr:yun", label: "Arduino Yún", family: "avr" },
  fio: { fqbn: "arduino:avr:fio", label: "Arduino Fio", family: "avr" },
  lilypadatmega328: {
    fqbn: "arduino:avr:lilypad:cpu=atmega328",
    label: "LilyPad Arduino (ATmega328P)",
    family: "avr",
  },
  lilypadusb: {
    fqbn: "arduino:avr:LilyPadUSB",
    label: "LilyPad Arduino USB",
    family: "avr",
  },
  sparkfun_promicro16: {
    fqbn: "arduino:avr:leonardo",
    label: "SparkFun Pro Micro 16MHz (Leonardo-compatible)",
    family: "avr",
    exact: false,
    reason:
      'PlatformIO board "sparkfun_promicro16" uses ATmega32U4 and maps to compatible Arduino Leonardo (arduino:avr:leonardo).',
  },
  promicro: {
    fqbn: "arduino:avr:leonardo",
    label: "SparkFun Pro Micro 16MHz (Leonardo-compatible)",
    family: "avr",
    exact: false,
    reason:
      'PlatformIO board "promicro" uses ATmega32U4 and maps to compatible Arduino Leonardo (arduino:avr:leonardo).',
  },

  // ESP32 boards (verified against esp32:esp32@4.0.0 boards.txt; bundled SoCs: esp32, esp32s3, esp32c3)
  esp32dev: { fqbn: "esp32:esp32:esp32", label: "ESP32 Dev Module", family: "esp32" },
  "az-delivery-devkit-v4": {
    fqbn: "esp32:esp32:esp32",
    label: "ESP32 Dev Module",
    family: "esp32",
  },
  "esp32-s3-devkitc-1": {
    fqbn: "esp32:esp32:esp32s3",
    label: "ESP32-S3 Dev Module",
    family: "esp32",
  },
  "esp32-s3-devkitm-1": {
    fqbn: "esp32:esp32:esp32s3",
    label: "ESP32-S3 Dev Module",
    family: "esp32",
  },
  esp32s3: { fqbn: "esp32:esp32:esp32s3", label: "ESP32-S3 Dev Module", family: "esp32" },
  "esp32-c3-devkitm-1": {
    fqbn: "esp32:esp32:esp32c3",
    label: "ESP32-C3 Dev Module",
    family: "esp32",
  },
  "esp32-c3-devkitc-02": {
    fqbn: "esp32:esp32:esp32c3",
    label: "ESP32-C3 Dev Module",
    family: "esp32",
  },
  esp32c3: { fqbn: "esp32:esp32:esp32c3", label: "ESP32-C3 Dev Module", family: "esp32" },
  "esp32doit-devkit-v1": {
    fqbn: "esp32:esp32:esp32doit-devkit-v1",
    label: "DOIT ESP32 DevKit V1",
    family: "esp32",
  },
  "nodemcu-32s": {
    fqbn: "esp32:esp32:nodemcu-32s",
    label: "NodeMCU-32S",
    family: "esp32",
  },
  esp32cam: {
    fqbn: "esp32:esp32:esp32cam",
    label: "AI Thinker ESP32-CAM",
    family: "esp32",
  },
  lolin32: { fqbn: "esp32:esp32:lolin32", label: "WEMOS LOLIN32", family: "esp32" },
  lolin32_lite: {
    fqbn: "esp32:esp32:lolin32-lite",
    label: "WEMOS LOLIN32 Lite",
    family: "esp32",
  },
  "lolin32-lite": {
    fqbn: "esp32:esp32:lolin32-lite",
    label: "WEMOS LOLIN32 Lite",
    family: "esp32",
  },
  lolin_d32: { fqbn: "esp32:esp32:d32", label: "LOLIN D32", family: "esp32" },
  d32: { fqbn: "esp32:esp32:d32", label: "LOLIN D32", family: "esp32" },
  lolin_d32_pro: { fqbn: "esp32:esp32:d32_pro", label: "LOLIN D32 PRO", family: "esp32" },
  d32_pro: { fqbn: "esp32:esp32:d32_pro", label: "LOLIN D32 PRO", family: "esp32" },
  wemos_d1_mini32: {
    fqbn: "esp32:esp32:d1_mini32",
    label: "WEMOS D1 MINI ESP32",
    family: "esp32",
  },
  d1_mini32: {
    fqbn: "esp32:esp32:d1_mini32",
    label: "WEMOS D1 MINI ESP32",
    family: "esp32",
  },
  wemos_d1_uno32: {
    fqbn: "esp32:esp32:d1_uno32",
    label: "WEMOS D1 R32",
    family: "esp32",
  },
  d1_uno32: {
    fqbn: "esp32:esp32:d1_uno32",
    label: "WEMOS D1 R32",
    family: "esp32",
  },
  featheresp32: {
    fqbn: "esp32:esp32:featheresp32",
    label: "Adafruit ESP32 Feather",
    family: "esp32",
  },
  adafruit_feather_esp32_v2: {
    fqbn: "esp32:esp32:adafruit_feather_esp32_v2",
    label: "Adafruit Feather ESP32 V2",
    family: "esp32",
  },
  adafruit_feather_esp32s3: {
    fqbn: "esp32:esp32:adafruit_feather_esp32s3",
    label: "Adafruit Feather ESP32-S3",
    family: "esp32",
  },
  adafruit_feather_esp32s3_nopsram: {
    fqbn: "esp32:esp32:adafruit_feather_esp32s3_nopsram",
    label: "Adafruit Feather ESP32-S3 No PSRAM",
    family: "esp32",
  },
  adafruit_qtpy_esp32_pico: {
    fqbn: "esp32:esp32:adafruit_qtpy_esp32_pico",
    label: "Adafruit QT Py ESP32",
    family: "esp32",
  },
  adafruit_qtpy_esp32c3: {
    fqbn: "esp32:esp32:adafruit_qtpy_esp32c3",
    label: "Adafruit QT Py ESP32-C3",
    family: "esp32",
  },
  adafruit_qtpy_esp32s3_nopsram: {
    fqbn: "esp32:esp32:adafruit_qtpy_esp32s3_nopsram",
    label: "Adafruit QT Py ESP32-S3 No PSRAM",
    family: "esp32",
  },
  adafruit_qtpy_esp32s3_n4r2: {
    fqbn: "esp32:esp32:adafruit_qtpy_esp32s3_n4r2",
    label: "Adafruit QT Py ESP32-S3 N4R2",
    family: "esp32",
  },
  seeed_xiao_esp32c3: {
    fqbn: "esp32:esp32:XIAO_ESP32C3",
    label: "Seeed Studio XIAO ESP32-C3",
    family: "esp32",
  },
  xiao_esp32c3: {
    fqbn: "esp32:esp32:XIAO_ESP32C3",
    label: "Seeed Studio XIAO ESP32-C3",
    family: "esp32",
  },
  seeed_xiao_esp32s3: {
    fqbn: "esp32:esp32:XIAO_ESP32S3",
    label: "Seeed Studio XIAO ESP32-S3",
    family: "esp32",
  },
  xiao_esp32s3: {
    fqbn: "esp32:esp32:XIAO_ESP32S3",
    label: "Seeed Studio XIAO ESP32-S3",
    family: "esp32",
  },
  "esp-wrover-kit": {
    fqbn: "esp32:esp32:esp32wroverkit",
    label: "ESP32 Wrover Kit",
    family: "esp32",
  },
  esp32wroverkit: {
    fqbn: "esp32:esp32:esp32wroverkit",
    label: "ESP32 Wrover Kit",
    family: "esp32",
  },
  esp32wrover: {
    fqbn: "esp32:esp32:esp32wrover",
    label: "ESP32 Wrover Module",
    family: "esp32",
  },
  pico32: { fqbn: "esp32:esp32:pico32", label: "ESP32 PICO-D4", family: "esp32" },
  "m5stack-core-esp32": {
    fqbn: "esp32:esp32:m5stack_core",
    label: "M5Stack Core",
    family: "esp32",
  },
  m5stack_core: {
    fqbn: "esp32:esp32:m5stack_core",
    label: "M5Stack Core",
    family: "esp32",
  },
  "m5stack-core2": {
    fqbn: "esp32:esp32:m5stack_core2",
    label: "M5Stack Core2",
    family: "esp32",
  },
  m5stack_core2: {
    fqbn: "esp32:esp32:m5stack_core2",
    label: "M5Stack Core2",
    family: "esp32",
  },
  "m5stack-cores3": {
    fqbn: "esp32:esp32:m5stack_cores3",
    label: "M5Stack CoreS3",
    family: "esp32",
  },
  m5stack_cores3: {
    fqbn: "esp32:esp32:m5stack_cores3",
    label: "M5Stack CoreS3",
    family: "esp32",
  },
  "m5stick-c": {
    fqbn: "esp32:esp32:m5stack_stickc",
    label: "M5StickC",
    family: "esp32",
  },
  m5stack_stickc: {
    fqbn: "esp32:esp32:m5stack_stickc",
    label: "M5StickC",
    family: "esp32",
  },
  "m5stack-atom": {
    fqbn: "esp32:esp32:m5stack_atom",
    label: "M5Atom",
    family: "esp32",
  },
  m5stack_atom: {
    fqbn: "esp32:esp32:m5stack_atom",
    label: "M5Atom",
    family: "esp32",
  },
  "m5stack-atoms3": {
    fqbn: "esp32:esp32:m5stack_atoms3",
    label: "M5AtomS3",
    family: "esp32",
  },
  m5stack_atoms3: {
    fqbn: "esp32:esp32:m5stack_atoms3",
    label: "M5AtomS3",
    family: "esp32",
  },
  "m5stack-stamps3": {
    fqbn: "esp32:esp32:m5stack_stamp_s3",
    label: "M5StampS3",
    family: "esp32",
  },
  m5stack_stamp_s3: {
    fqbn: "esp32:esp32:m5stack_stamp_s3",
    label: "M5StampS3",
    family: "esp32",
  },
  "ttgo-t1": {
    fqbn: "esp32:esp32:lilygo_t_display",
    label: "LilyGo T-Display",
    family: "esp32",
  },
  "lilygo-t-display": {
    fqbn: "esp32:esp32:lilygo_t_display",
    label: "LilyGo T-Display",
    family: "esp32",
  },
  lilygo_t_display: {
    fqbn: "esp32:esp32:lilygo_t_display",
    label: "LilyGo T-Display",
    family: "esp32",
  },
  "lilygo-t-display-s3": {
    fqbn: "esp32:esp32:lilygo_t_display_s3",
    label: "LilyGo T-Display-S3",
    family: "esp32",
  },
  lilygo_t_display_s3: {
    fqbn: "esp32:esp32:lilygo_t_display_s3",
    label: "LilyGo T-Display-S3",
    family: "esp32",
  },
  "ttgo-lora32-v1": {
    fqbn: "esp32:esp32:ttgo-lora32",
    label: "TTGO LoRa32-OLED",
    family: "esp32",
  },
  "ttgo-lora32-v2": {
    fqbn: "esp32:esp32:ttgo-lora32",
    label: "TTGO LoRa32-OLED",
    family: "esp32",
  },
  "ttgo-lora32": {
    fqbn: "esp32:esp32:ttgo-lora32",
    label: "TTGO LoRa32-OLED",
    family: "esp32",
  },
  heltec_wifi_kit_32: {
    fqbn: "esp32:esp32:heltec_wifi_kit_32",
    label: "Heltec WiFi Kit 32",
    family: "esp32",
  },
  heltec_wifi_kit_32_v3: {
    fqbn: "esp32:esp32:heltec_wifi_kit_32_V3",
    label: "Heltec WiFi Kit 32 V3",
    family: "esp32",
  },
  heltec_wifi_lora_32_v2: {
    fqbn: "esp32:esp32:heltec_wifi_lora_32_V2",
    label: "Heltec WiFi LoRa 32 V2",
    family: "esp32",
  },
  heltec_wifi_lora_32_v3: {
    fqbn: "esp32:esp32:heltec_wifi_lora_32_V3",
    label: "Heltec WiFi LoRa 32 V3",
    family: "esp32",
  },
  lolin_c3_mini: {
    fqbn: "esp32:esp32:lolin_c3_mini",
    label: "LOLIN C3 Mini",
    family: "esp32",
  },
  lolin_s3: { fqbn: "esp32:esp32:lolin_s3", label: "LOLIN S3", family: "esp32" },
  lolin_s3_mini: {
    fqbn: "esp32:esp32:lolin_s3_mini",
    label: "LOLIN S3 Mini",
    family: "esp32",
  },
  firebeetle32: {
    fqbn: "esp32:esp32:firebeetle32",
    label: "FireBeetle-ESP32",
    family: "esp32",
  },
  dfrobot_firebeetle2_esp32e: {
    fqbn: "esp32:esp32:dfrobot_firebeetle2_esp32e",
    label: "FireBeetle 2 ESP32-E",
    family: "esp32",
  },
  dfrobot_firebeetle2_esp32s3: {
    fqbn: "esp32:esp32:dfrobot_firebeetle2_esp32s3",
    label: "FireBeetle 2 ESP32-S3",
    family: "esp32",
  },
  dfrobot_beetle_esp32c3: {
    fqbn: "esp32:esp32:dfrobot_beetle_esp32c3",
    label: "DFRobot Beetle ESP32-C3",
    family: "esp32",
  },
  esp32thing: {
    fqbn: "esp32:esp32:esp32thing",
    label: "SparkFun ESP32 Thing",
    family: "esp32",
  },
  esp32thing_plus: {
    fqbn: "esp32:esp32:esp32thing_plus",
    label: "SparkFun ESP32 Thing Plus",
    family: "esp32",
  },
  tinypico: { fqbn: "esp32:esp32:um_tinypico", label: "UM TinyPICO", family: "esp32" },
  um_tinypico: { fqbn: "esp32:esp32:um_tinypico", label: "UM TinyPICO", family: "esp32" },
  um_feathers3: {
    fqbn: "esp32:esp32:um_feathers3",
    label: "UM FeatherS3",
    family: "esp32",
  },
  um_tinys3: { fqbn: "esp32:esp32:um_tinys3", label: "UM TinyS3", family: "esp32" },
  um_pros3: { fqbn: "esp32:esp32:um_pros3", label: "UM PROS3", family: "esp32" },
  "wt32-eth01": { fqbn: "esp32:esp32:wt32-eth01", label: "WT32-ETH01", family: "esp32" },
  "esp32-c3-supermini": {
    fqbn: "esp32:esp32:nologo_esp32c3_super_mini",
    label: "ESP32-C3 Super Mini",
    family: "esp32",
  },
  nologo_esp32c3_super_mini: {
    fqbn: "esp32:esp32:nologo_esp32c3_super_mini",
    label: "ESP32-C3 Super Mini",
    family: "esp32",
  },
  waveshare_esp32_s3_zero: {
    fqbn: "esp32:esp32:waveshare_esp32_s3_zero",
    label: "Waveshare ESP32-S3-Zero",
    family: "esp32",
  },
  waveshare_esp32_c3_zero: {
    fqbn: "esp32:esp32:waveshare_esp32_c3_zero",
    label: "Waveshare ESP32-C3-Zero",
    family: "esp32",
  },
  mhetesp32devkit: {
    fqbn: "esp32:esp32:mhetesp32devkit",
    label: "MH ET LIVE ESP32DevKIT",
    family: "esp32",
  },
};

const FQBN_LABELS = new Map<string, string>(
  Object.values(KNOWN_PLATFORMIO_BOARDS).map((spec) => [spec.fqbn, spec.label]),
);

const PRUNED_ESP32_SOC_RE =
  /(?:^|[-_])(?:esp32[-_]?(?:s2|c6|c5|h2|p4|c2|s31)|s2[-_]?mini|feathers2|tinys2|tinyc6)(?:$|[-_])/i;

const AVR_BUILTIN_LIBS = new Set(["eeprom", "hid", "spi", "softwareserial", "wire"]);

const ESP32_BUILTIN_LIBS = new Set([
  "arduinoota",
  "asyncudp",
  "ble",
  "bleaudio",
  "bluetoothserial",
  "console",
  "dnsserver",
  "eeprom",
  "esp32",
  "esp_hostedota",
  "esp_i2s",
  "esp_now",
  "esp_sr",
  "esp_video",
  "espmdns",
  "ethernet",
  "ffat",
  "fs",
  "hash",
  "httpclient",
  "httpupdate",
  "httpupdateserver",
  "insights",
  "littlefs",
  "matter",
  "netbios",
  "network",
  "networkclientsecure",
  "openthread",
  "ppp",
  "preferences",
  "rainmaker",
  "sd",
  "sd_mmc",
  "simpleble",
  "spi",
  "spiffs",
  "ticker",
  "update",
  "usb",
  "webserver",
  "wifi",
  "wifiprov",
  "wire",
  "zigbee",
]);

function normalizeConfigPath(configPath: string): { configPath: string; projectDir: string } {
  const cleaned = `/${configPath.replace(/^\/+/, "").replace(/\/+$/, "")}`;
  const idx = cleaned.lastIndexOf("/");
  const projectDir = idx <= 0 ? "/" : cleaned.slice(0, idx);
  return { configPath: cleaned, projectDir };
}

function stripInlineComment(rawLine: string): string {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < rawLine.length; i += 1) {
    const ch = rawLine[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (!inSingle && ch === "\\") {
      escaped = true;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && (ch === ";" || ch === "#")) {
      const prev = i > 0 ? rawLine[i - 1]! : "";
      if (prev === " " || prev === "\t") {
        return rawLine.slice(0, i).trimEnd();
      }
    }
  }
  return rawLine;
}

function splitOutsideQuotes(raw: string, delimiter: string): string[] {
  const parts: string[] = [];
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let start = 0;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (!inSingle && ch === "\\") {
      escaped = true;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === delimiter) {
      parts.push(raw.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(raw.slice(start));
  return parts;
}

function splitListValue(raw: string | undefined, splitCommas = true): string[] {
  if (!raw) return [];
  const items: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const segments = splitCommas ? splitOutsideQuotes(line, ",") : [line];
    for (const seg of segments) {
      const trimmed = seg.trim();
      if (trimmed.length > 0) {
        items.push(trimmed);
      }
    }
  }
  return items;
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return parsed;
}

function normalizeRelativeProjectDir(
  raw: string | undefined,
  fallback: string,
  fieldName: string,
  diagnostics: PlatformIODiagnostic[],
): string {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return fallback;
  if (trimmed === ".") return ".";

  let normalized = trimmed.replace(/\\/g, "/");
  normalized = normalized.replace(/^(?:\.\/)+/, "").replace(/^\/+|\/+$/g, "");
  const segments = normalized.split("/").filter(Boolean);
  if (normalized.length === 0 || segments.some((seg) => seg === "..")) {
    diagnostics.push({
      severity: "warning",
      code: "invalid-config",
      message: `Invalid [platformio] ${fieldName} "${trimmed}" (must be a relative path inside the workspace); using "${fallback}".`,
    });
    return fallback;
  }
  return segments.join("/");
}

export function tokenizeBuildFlags(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let hasToken = false;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;

    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        current += ch;
      }
      continue;
    }

    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      } else if (ch === "\\" && i + 1 < raw.length) {
        const next = raw[i + 1]!;
        if (next === '"' || next === "\\") {
          current += next;
          i += 1;
        } else {
          current += ch;
        }
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      hasToken = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      hasToken = true;
      continue;
    }
    if (ch === "\\") {
      hasToken = true;
      if (i + 1 < raw.length) {
        current += raw[i + 1]!;
        i += 1;
      } else {
        current += "\\";
      }
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }
  return tokens;
}

export function parsePlatformIOIni(
  iniText: string,
  rawConfigPath = "/platformio.ini",
): PlatformIOProject {
  const { configPath, projectDir } = normalizeConfigPath(rawConfigPath);
  const cleanedText = iniText.replace(/^\uFEFF/, "");

  const rawSections = new Map<string, Record<string, string>>();
  const sectionOrder: string[] = [];
  let currentSection: string | null = null;
  let currentKey: string | null = null;

  for (const rawLine of cleanedText.split(/\r?\n/)) {
    const trimmedRaw = rawLine.trim();
    if (trimmedRaw.length === 0) continue;
    if (trimmedRaw.startsWith(";") || trimmedRaw.startsWith("#")) continue;

    const line = stripInlineComment(rawLine);
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;

    const sectionMatch = /^\[([^\]]+)\]$/.exec(trimmed);
    if (sectionMatch?.[1]) {
      const sectionName = sectionMatch[1].trim();
      currentSection = sectionName;
      currentKey = null;
      if (!rawSections.has(sectionName)) {
        rawSections.set(sectionName, {});
        sectionOrder.push(sectionName);
      }
      continue;
    }

    if (!currentSection) continue;
    const sectionObj = rawSections.get(currentSection)!;

    const isIndented = line[0] === " " || line[0] === "\t";
    if (isIndented && currentKey !== null) {
      const existing = sectionObj[currentKey] ?? "";
      sectionObj[currentKey] = existing.length > 0 ? `${existing}\n${trimmed}` : trimmed;
      continue;
    }

    const eqIdx = line.indexOf("=");
    const colonIdx = eqIdx >= 0 ? -1 : line.indexOf(":");
    const sepIdx = eqIdx >= 0 ? eqIdx : colonIdx;
    if (sepIdx > 0) {
      const key = line.slice(0, sepIdx).trim().toLowerCase();
      const val = line.slice(sepIdx + 1).trim();
      if (key.length > 0) {
        sectionObj[key] = val;
        currentKey = key;
      }
    }
  }

  const sectionLookup = new Map<string, string>();
  for (const name of sectionOrder) {
    if (!sectionLookup.has(name.toLowerCase())) {
      sectionLookup.set(name.toLowerCase(), name);
    }
  }

  const findSectionName = (name: string): string | null => {
    if (rawSections.has(name)) return name;
    return sectionLookup.get(name.toLowerCase()) ?? null;
  };

  const resolvedCache = new Map<string, Record<string, string>>();
  const resolveSectionOptions = (
    sectionName: string,
    visiting = new Set<string>(),
  ): Record<string, string> => {
    const canonical = findSectionName(sectionName);
    if (!canonical) return {};
    const cached = resolvedCache.get(canonical);
    if (cached) return cached;
    if (visiting.has(canonical)) return {};

    const nextVisiting = new Set(visiting);
    nextVisiting.add(canonical);

    const own = rawSections.get(canonical) ?? {};
    const merged: Record<string, string> = {};

    const isEnvSection = canonical.toLowerCase().startsWith("env:");
    if (isEnvSection) {
      const baseEnvSection = findSectionName("env");
      if (baseEnvSection && baseEnvSection !== canonical) {
        Object.assign(merged, resolveSectionOptions(baseEnvSection, nextVisiting));
      }
    }

    if (own.extends) {
      for (const parentRef of splitListValue(own.extends, true)) {
        const parentSection = findSectionName(parentRef);
        if (parentSection && parentSection !== canonical) {
          Object.assign(merged, resolveSectionOptions(parentSection, nextVisiting));
        }
      }
    }

    for (const [k, v] of Object.entries(own)) {
      if (k === "extends") continue;
      merged[k] = v;
    }

    resolvedCache.set(canonical, merged);
    return merged;
  };

  const interpolateOption = (
    sectionName: string,
    optionKey: string,
    visited = new Set<string>(),
    depth = 0,
  ): string | undefined => {
    const resolved = resolveSectionOptions(sectionName);
    const raw = resolved[optionKey];
    if (raw === undefined) return undefined;
    if (depth >= 16) return raw;

    const visitKey = `${sectionName.toLowerCase()}.${optionKey.toLowerCase()}`;
    if (visited.has(visitKey)) return raw;

    const nextVisited = new Set(visited);
    nextVisited.add(visitKey);
    return interpolateString(raw, sectionName, nextVisited, depth + 1);
  };

  const interpolateString = (
    raw: string,
    currentSection: string,
    visited: Set<string>,
    depth: number,
  ): string => {
    if (depth >= 16 || !raw.includes("${")) return raw;
    return raw.replace(/\$\{([^}]+)\}/g, (fullMatch, expr: string) => {
      const dotIdx = expr.indexOf(".");
      if (dotIdx <= 0 || dotIdx >= expr.length - 1) return fullMatch;

      const targetSectionRaw = expr.slice(0, dotIdx).trim();
      const targetOption = expr.slice(dotIdx + 1).trim().toLowerCase();
      if (!targetSectionRaw || !targetOption) return fullMatch;

      if (targetSectionRaw.toLowerCase() === "sysenv") {
        return "";
      }

      const targetSection =
        targetSectionRaw.toLowerCase() === "this"
          ? currentSection
          : findSectionName(targetSectionRaw);
      if (!targetSection) return fullMatch;

      const targetVisitKey = `${targetSection.toLowerCase()}.${targetOption}`;
      if (visited.has(targetVisitKey)) return fullMatch;

      const resolved = interpolateOption(targetSection, targetOption, visited, depth);
      return resolved !== undefined ? resolved : fullMatch;
    });
  };

  const resolveAllInterpolated = (sectionName: string): Record<string, string> => {
    const resolved = resolveSectionOptions(sectionName);
    const out: Record<string, string> = {};
    for (const key of Object.keys(resolved)) {
      const val = interpolateOption(sectionName, key);
      if (val !== undefined) {
        out[key] = val;
      }
    }
    return out;
  };

  const parseDiagnostics: PlatformIODiagnostic[] = [];

  const pioSectionName = findSectionName("platformio");
  const pioOptions = pioSectionName ? resolveAllInterpolated(pioSectionName) : {};
  const defaultEnvs = splitListValue(pioOptions.default_envs, true);
  const srcDir = normalizeRelativeProjectDir(
    pioOptions.src_dir,
    "src",
    "src_dir",
    parseDiagnostics,
  );
  const includeDir = normalizeRelativeProjectDir(
    pioOptions.include_dir,
    "include",
    "include_dir",
    parseDiagnostics,
  );
  const libDir = normalizeRelativeProjectDir(
    pioOptions.lib_dir,
    "lib",
    "lib_dir",
    parseDiagnostics,
  );

  const environments: PlatformIOEnvironment[] = [];
  for (const sectionName of sectionOrder) {
    if (!sectionName.toLowerCase().startsWith("env:")) continue;
    const envName = sectionName.slice(4).trim();
    if (!envName) continue;

    const opts = resolveAllInterpolated(sectionName);
    const frameworks = (opts.framework ?? "")
      .split(/[\s,]+/)
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);

    const buildFlags = opts.build_flags ? tokenizeBuildFlags(opts.build_flags) : [];
    const libDeps = splitListValue(opts.lib_deps, true);
    const libExtraDirs = splitListValue(opts.lib_extra_dirs, true)
      .map((dir) => dir.replace(/\\/g, "/").replace(/\/+$/, ""))
      .filter(Boolean);

    environments.push({
      name: envName,
      platform: opts.platform || undefined,
      board: opts.board || undefined,
      frameworks,
      monitorSpeed: parsePositiveInt(opts.monitor_speed),
      uploadSpeed: parsePositiveInt(opts.upload_speed),
      buildFlags,
      libDeps,
      libExtraDirs,
      rawOptions: opts,
    });
  }

  if (environments.length === 0) {
    parseDiagnostics.push({
      severity: "error",
      code: "missing-env",
      message: "No [env:<name>] environments found in platformio.ini.",
    });
  }

  const envNames = new Set(environments.map((env) => env.name));
  const matchedDefaultEnv = defaultEnvs.find((name) => envNames.has(name)) ?? null;
  if (defaultEnvs.length > 0 && matchedDefaultEnv === null && environments.length > 0) {
    parseDiagnostics.push({
      severity: "warning",
      code: "invalid-config",
      message: `None of [platformio] default_envs (${defaultEnvs.join(", ")}) match a declared [env:*] section; using "${environments[0]!.name}".`,
    });
  }

  const defaultEnvName = matchedDefaultEnv ?? environments[0]?.name ?? null;

  return {
    configPath,
    projectDir,
    platformio: {
      defaultEnvs,
      srcDir,
      includeDir,
      libDir,
    },
    environments,
    defaultEnvName,
    parseDiagnostics,
  };
}

function detectPlatformFamily(platform: string | undefined): "avr" | "esp32" | "unsupported" | null {
  if (!platform) return null;
  const trimmed = platform.trim().toLowerCase();
  if (!trimmed) return null;
  if (/^atmelavr(?:@|$)/.test(trimmed) || trimmed.includes("platform-atmelavr")) {
    return "avr";
  }
  if (/^espressif32(?:@|$)/.test(trimmed) || trimmed.includes("platform-espressif32")) {
    return "esp32";
  }
  return "unsupported";
}

export function formatBoardLabel(fqbn: string): string {
  const preset = BOARD_PRESETS.find((b) => b.fqbn === fqbn);
  if (preset) return preset.name;
  const known = FQBN_LABELS.get(fqbn);
  if (known) return known;
  return fqbn;
}

export function mapPlatformIOBoardToFqbn(
  board?: string,
  platform?: string,
): PlatformIOBoardMapping {
  const normalizedBoard = board?.trim().toLowerCase();
  const platformFamily = detectPlatformFamily(platform);

  if (platformFamily === "unsupported") {
    return {
      fqbn: null,
      label: board?.trim() || platform?.trim() || "Unsupported platform",
      family: null,
      exact: false,
      isPreset: false,
      reason: `Platform "${platform}" is not installed in the offline toolchain (installed platforms: atmelavr, espressif32).`,
    };
  }

  if (normalizedBoard && PRUNED_ESP32_SOC_RE.test(normalizedBoard)) {
    return {
      fqbn: null,
      label: board!.trim(),
      family: "esp32",
      exact: false,
      isPreset: false,
      reason: `ESP32 board "${board}" targets an ESP32 SoC variant whose SDK libraries are not bundled in the offline toolchain image (bundled ESP32 SoCs: esp32, esp32s3, esp32c3).`,
    };
  }

  if (normalizedBoard) {
    const known = KNOWN_PLATFORMIO_BOARDS[normalizedBoard];
    if (known) {
      if (platformFamily && known.family !== platformFamily) {
        return {
          fqbn: null,
          label: board!.trim(),
          family: null,
          exact: false,
          isPreset: false,
          reason: `Board "${board}" belongs to "${known.family}" which conflicts with platform "${platform}".`,
        };
      }
      return {
        fqbn: known.fqbn,
        label: known.label,
        family: known.family,
        exact: known.exact ?? true,
        isPreset: PRESET_FQBN_SET.has(known.fqbn),
        ...(known.reason ? { reason: known.reason } : {}),
      };
    }
  }

  const looksEsp32 =
    platformFamily === "esp32" || (normalizedBoard !== undefined && normalizedBoard.includes("esp32"));
  if (looksEsp32) {
    const fqbn = normalizedBoard?.includes("s3")
      ? "esp32:esp32:esp32s3"
      : normalizedBoard?.includes("c3")
        ? "esp32:esp32:esp32c3"
        : "esp32:esp32:esp32";
    const label = formatBoardLabel(fqbn);
    return {
      fqbn,
      label,
      family: "esp32",
      exact: false,
      isPreset: PRESET_FQBN_SET.has(fqbn),
      reason: board
        ? `PlatformIO board "${board}" is not explicitly mapped; falling back to "${label}" (${fqbn}).`
        : `No board specified for espressif32; defaulting to "${label}" (${fqbn}).`,
    };
  }

  if (platformFamily === "avr") {
    const fqbn =
      normalizedBoard?.includes("mega") || normalizedBoard?.includes("2560")
        ? "arduino:avr:mega"
        : normalizedBoard?.includes("nano")
          ? "arduino:avr:nano"
          : normalizedBoard?.includes("32u4") ||
              normalizedBoard?.includes("leonardo") ||
              normalizedBoard?.includes("promicro")
            ? "arduino:avr:leonardo"
            : "arduino:avr:uno";
    const label = formatBoardLabel(fqbn);
    return {
      fqbn,
      label,
      family: "avr",
      exact: false,
      isPreset: PRESET_FQBN_SET.has(fqbn),
      reason: board
        ? `PlatformIO board "${board}" is not explicitly mapped; falling back to "${label}" (${fqbn}).`
        : `No board specified for atmelavr; defaulting to "${label}" (${fqbn}).`,
    };
  }

  return {
    fqbn: null,
    label: board?.trim() || "Unmapped board",
    family: null,
    exact: false,
    isPreset: false,
    reason: board
      ? `Unable to map PlatformIO board "${board}" (platform "${platform ?? "unspecified"}") to an installed AVR or ESP32 FQBN.`
      : "No board or supported platform declared in this PlatformIO environment.",
  };
}

function extractLibDepCandidateNames(spec: string): { isLocal: boolean; names: string[] } {
  const trimmed = spec.trim();
  const eqIdx = trimmed.indexOf("=");
  const alias =
    eqIdx > 0 && !trimmed.slice(0, eqIdx).includes(" ") && !trimmed.slice(0, eqIdx).includes("/")
      ? trimmed.slice(0, eqIdx).trim()
      : null;
  const target = alias ? trimmed.slice(eqIdx + 1).trim() : trimmed;

  if (/^(?:file|symlink):\/\//i.test(target)) {
    return { isLocal: true, names: [] };
  }

  const names = new Set<string>();
  if (alias) names.add(alias.toLowerCase());

  // Strip registry/git/zip version suffixes like @^1.2.3 or #v1.0.0
  const withoutVersion = target.replace(/\s*[@#].*$/, "").trim();
  if (/^https?:\/\//i.test(withoutVersion) || /^git\+/i.test(withoutVersion)) {
    const lastSeg = withoutVersion.replace(/\/+$/, "").split("/").pop() ?? "";
    const repoName = lastSeg.replace(/\.git$/i, "").replace(/\.zip$/i, "");
    if (repoName) names.add(repoName.toLowerCase());
  } else {
    const slashParts = withoutVersion.split("/");
    const pkgName = (slashParts[slashParts.length - 1] ?? "").trim();
    if (pkgName) names.add(pkgName.toLowerCase());
  }

  return { isLocal: false, names: [...names] };
}

function isBuiltinLibraryName(name: string, family: "avr" | "esp32" | null): boolean {
  const lower = name.toLowerCase();
  if (family === "avr") return AVR_BUILTIN_LIBS.has(lower);
  if (family === "esp32") return ESP32_BUILTIN_LIBS.has(lower);
  return AVR_BUILTIN_LIBS.has(lower) || ESP32_BUILTIN_LIBS.has(lower);
}

export function analyzePlatformIOEnvironment(
  env: PlatformIOEnvironment,
  options?: { localLibraryNames?: Iterable<string> },
): PlatformIOEnvAnalysis {
  const diagnostics: PlatformIODiagnostic[] = [];
  const boardMapping = mapPlatformIOBoardToFqbn(env.board, env.platform);

  let isArduinoFramework = true;
  if (env.frameworks.length === 0) {
    diagnostics.push({
      severity: "warning",
      code: "missing-framework",
      envName: env.name,
      message: `[env:${env.name}] does not declare "framework"; assuming Arduino framework.`,
    });
  } else if (env.frameworks.length !== 1 || env.frameworks[0] !== "arduino") {
    isArduinoFramework = false;
    diagnostics.push({
      severity: "error",
      code: "unsupported-framework",
      envName: env.name,
      message: `[env:${env.name}] uses framework "${env.frameworks.join(", ")}", which is unsupported offline inside unkernel (only framework = arduino is supported).`,
    });
  }

  if (boardMapping.fqbn === null) {
    diagnostics.push({
      severity: "error",
      code: boardMapping.family === null && env.platform ? "unsupported-platform" : "unsupported-board",
      envName: env.name,
      message: boardMapping.reason ?? `[env:${env.name}] has an unsupported board or platform.`,
    });
  } else if (!boardMapping.exact) {
    diagnostics.push({
      severity: "warning",
      code: "approximate-board",
      envName: env.name,
      message:
        boardMapping.reason ??
        `[env:${env.name}] board "${env.board ?? ""}" mapped approximately to ${boardMapping.fqbn}.`,
    });
  }

  const localNames = new Set<string>();
  if (options?.localLibraryNames) {
    for (const name of options.localLibraryNames) {
      localNames.add(name.toLowerCase());
    }
  }

  const externalLibDeps: string[] = [];
  for (const dep of env.libDeps) {
    const parsed = extractLibDepCandidateNames(dep);
    if (parsed.isLocal) continue;
    const satisfiedLocally = parsed.names.some(
      (candidate) =>
        localNames.has(candidate) || isBuiltinLibraryName(candidate, boardMapping.family),
    );
    if (!satisfiedLocally) {
      externalLibDeps.push(dep);
    }
  }

  if (externalLibDeps.length > 0) {
    diagnostics.push({
      severity: "warning",
      code: "external-lib-deps",
      envName: env.name,
      message: `Offline mode cannot download external lib_deps (${externalLibDeps.join(", ")}). Vendor libraries under lib/ or use built-in core libraries.`,
    });
  }

  return {
    env,
    boardMapping,
    isArduinoFramework,
    canCompileOffline: isArduinoFramework && boardMapping.fqbn !== null,
    externalLibDeps,
    diagnostics,
  };
}

function parentDirOf(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx <= 0 ? "/" : filePath.slice(0, idx);
}

function isUnderDir(filePath: string, dirPath: string): boolean {
  if (dirPath === "/") return filePath.startsWith("/");
  return filePath === dirPath || filePath.startsWith(`${dirPath}/`);
}

function collectInoDirs(entries: readonly WorkspaceEntry[]): string[] {
  const dirs: string[] = [];
  const walk = (list: readonly WorkspaceEntry[], parent: string) => {
    for (const entry of list) {
      if (entry.type === "file" && entry.name.toLowerCase().endsWith(".ino")) {
        dirs.push(parent);
      } else if (entry.type === "dir" && entry.children) {
        walk(entry.children, entry.path);
      }
    }
  };
  walk(entries, "/");
  return dirs;
}

export function findPlatformIOConfigPaths(entries: readonly WorkspaceEntry[]): string[] {
  const found: string[] = [];
  const walk = (list: readonly WorkspaceEntry[]) => {
    for (const entry of list) {
      if (entry.type === "file" && entry.name.toLowerCase() === "platformio.ini") {
        found.push(entry.path);
      } else if (entry.type === "dir" && entry.children) {
        walk(entry.children);
      }
    }
  };
  walk(entries);
  return found.sort((a, b) => {
    const depthDiff = a.split("/").length - b.split("/").length;
    return depthDiff !== 0 ? depthDiff : a.localeCompare(b);
  });
}

export function inferPlatformIOConfigPath(
  activePath: string | null,
  entries: readonly WorkspaceEntry[],
): string | null {
  const pioPaths = findPlatformIOConfigPaths(entries);
  if (pioPaths.length === 0) return null;

  if (activePath) {
    let bestMatch: string | null = null;
    let bestDirLen = -1;
    for (const pioPath of pioPaths) {
      const pioDir = parentDirOf(pioPath);
      if (isUnderDir(activePath, pioDir) && pioDir.length > bestDirLen) {
        bestMatch = pioPath;
        bestDirLen = pioDir.length;
      }
    }
    if (bestMatch) return bestMatch;
    return null;
  }

  if (pioPaths.includes("/platformio.ini")) {
    return "/platformio.ini";
  }

  const pioDirs = pioPaths.map(parentDirOf);
  const hasExternalIno = collectInoDirs(entries).some(
    (inoDir) => !pioDirs.some((pioDir) => isUnderDir(inoDir, pioDir)),
  );
  return hasExternalIno ? null : pioPaths[0]!;
}

function findFirstFileByExt(entries: readonly WorkspaceEntry[], preferredExt: string): string | null {
  for (const entry of entries) {
    if (entry.type === "file" && entry.name.endsWith(preferredExt)) return entry.path;
  }
  for (const entry of entries) {
    if (entry.type === "dir" && entry.children) {
      const nested = findFirstFileByExt(entry.children, preferredExt);
      if (nested) return nested;
    }
  }
  return null;
}

function flattenWorkspaceFilePaths(entries: readonly WorkspaceEntry[]): string[] {
  const out: string[] = [];
  const walk = (list: readonly WorkspaceEntry[]) => {
    for (const entry of list) {
      if (entry.type === "file") {
        out.push(entry.path);
      } else if (entry.type === "dir" && entry.children) {
        walk(entry.children);
      }
    }
  };
  walk(entries);
  return out;
}

function resolveWorkspaceRelativeDir(projectDir: string, relOrAbs: string): string | null {
  const cleaned = relOrAbs.trim().replace(/\\/g, "/");
  if (!cleaned) return null;
  let joined: string;
  if (cleaned.startsWith("/workspace/")) {
    joined = cleaned.slice("/workspace".length);
  } else if (cleaned === "/workspace") {
    joined = "/";
  } else if (cleaned.startsWith("/")) {
    joined = cleaned;
  } else {
    joined = projectDir === "/" ? `/${cleaned}` : `${projectDir}/${cleaned}`;
  }

  const out: string[] = [];
  for (const seg of joined.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else {
      out.push(seg);
    }
  }
  return `/${out.join("/")}`;
}

export function selectInitialWorkspaceFile(
  entries: readonly WorkspaceEntry[],
  pioProject?: PlatformIOProject | null,
): string | null {
  if (pioProject) {
    const srcRoot =
      resolveWorkspaceRelativeDir(pioProject.projectDir, pioProject.platformio.srcDir) ?? "/src";
    const allFiles = flattenWorkspaceFilePaths(entries);
    const srcFiles = allFiles.filter((filePath) =>
      srcRoot === "/" ? filePath.startsWith("/") : filePath.startsWith(`${srcRoot}/`),
    );

    const directChildren = srcFiles.filter((filePath) => parentDirOf(filePath) === srcRoot);
    const mainCpp =
      srcFiles.find((p) => p === (srcRoot === "/" ? "/main.cpp" : `${srcRoot}/main.cpp`)) ??
      srcFiles.find((p) => p.toLowerCase().endsWith("/main.cpp"));
    if (mainCpp) return mainCpp;

    const mainIno =
      srcFiles.find((p) => p === (srcRoot === "/" ? "/main.ino" : `${srcRoot}/main.ino`)) ??
      srcFiles.find((p) => p.toLowerCase().endsWith("/main.ino"));
    if (mainIno) return mainIno;

    const directIno = directChildren.find((p) => p.toLowerCase().endsWith(".ino"));
    if (directIno) return directIno;

    const mainC =
      srcFiles.find((p) => p === (srcRoot === "/" ? "/main.c" : `${srcRoot}/main.c`)) ??
      srcFiles.find((p) => p.toLowerCase().endsWith("/main.c"));
    if (mainC) return mainC;

    const anySource = srcFiles.find((p) => {
      const lower = p.toLowerCase();
      return (
        lower.endsWith(".cpp") ||
        lower.endsWith(".cc") ||
        lower.endsWith(".cxx") ||
        lower.endsWith(".c") ||
        lower.endsWith(".ino")
      );
    });
    if (anySource) return anySource;

    if (allFiles.includes(pioProject.configPath)) {
      return pioProject.configPath;
    }
  }

  return (
    findFirstFileByExt(entries, ".ino") ??
    findFirstFileByExt(entries, ".rs") ??
    findFirstFileByExt(entries, ".cpp") ??
    findFirstFileByExt(entries, ".c") ??
    findFirstFileByExt(entries, ".md")
  );
}

function findDirectoryEntry(
  entries: readonly WorkspaceEntry[],
  targetDirPath: string,
): WorkspaceEntry | null {
  if (targetDirPath === "/") {
    return { path: "/", name: "/", type: "dir", children: [...entries] };
  }
  for (const entry of entries) {
    if (entry.type !== "dir") continue;
    if (entry.path === targetDirPath) return entry;
    if (targetDirPath.startsWith(`${entry.path}/`) && entry.children) {
      const nested = findDirectoryEntry(entry.children, targetDirPath);
      if (nested) return nested;
    }
  }
  return null;
}

export function collectLocalLibraryNames(
  entries: readonly WorkspaceEntry[],
  projectDir: string,
  libDir: string,
  libExtraDirs?: readonly string[],
): Set<string> {
  const names = new Set<string>();
  const candidateRoots = [libDir, ...(libExtraDirs ?? [])];

  for (const rawDir of candidateRoots) {
    const resolved = resolveWorkspaceRelativeDir(projectDir, rawDir);
    if (!resolved) continue;
    const dirEntry = findDirectoryEntry(entries, resolved);
    if (!dirEntry?.children) continue;
    for (const child of dirEntry.children) {
      if (child.type === "dir" && !child.name.startsWith(".")) {
        names.add(child.name);
      }
    }
  }

  return names;
}
