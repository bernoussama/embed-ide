import {
  normalizeWorkspacePath,
  type EditableWorkspace,
  type WorkspaceEntry,
} from "./workspace.ts";

export const STARTER_BLINK_AVR = `#include <Arduino.h>

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  Serial.println("AVR blink: HIGH");
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  Serial.println("AVR blink: LOW");
  delay(500);
}
`;

export const STARTER_BLINK_ESP32 = `#include <Arduino.h>

#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.println("ESP32 Blink ready");
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  Serial.println("ESP32 blink: HIGH");
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  Serial.println("ESP32 blink: LOW");
  delay(500);
}
`;

/** Uses every simulator part; pairs with STARTER_SIM_DEMO_DIAGRAM. */
export const STARTER_SIM_DEMO = `/*
  Simulator demo: one of every part in the simulator, wired to an Arduino Uno.
  Open the Simulator tab (right sidebar) and press Run, then:

    - turn the knob (A1)                     -> dims the yellow LED (D5, PWM)
    - press the button (D2)                  -> RGB LED goes to the next color
    - slide the switch (D4) to the right     -> sound on: beeps on button presses
    - drag the light slider under the board  -> green LED (D13) turns on when it's dark
    - type r, g, b, w or x in Serial Monitor -> RGB LED red, green, blue, white, off

  A status line is printed every half second.
*/

const int BUTTON_PIN = 2;     // pushbutton to GND
const int SWITCH_PIN = 4;     // slide switch to GND
const int KNOB_LED_PIN = 5;   // LED dimmed by the knob (PWM pin)
const int RGB_BLUE_PIN = 6;   // RGB LED, common cathode (PWM pins)
const int RGB_GREEN_PIN = 9;
const int RGB_RED_PIN = 10;
const int BUZZER_PIN = 12;    // passive buzzer
const int NIGHT_LED_PIN = 13; // LED that lights up in the dark (also the Uno's built-in LED)
const int LIGHT_PIN = A0;     // light sensor module, AO
const int KNOB_PIN = A1;      // potentiometer

const float DARK_LUX = 50;    // below this it counts as dark

struct Color {
  const char *name;
  byte red, green, blue;
};

const Color COLORS[] = {
  {"red", 255, 0, 0},
  {"green", 0, 255, 0},
  {"blue", 0, 0, 255},
  {"purple", 120, 0, 255},
  {"white", 255, 255, 255},
  {"off", 0, 0, 0},
};
const int COLOR_COUNT = sizeof(COLORS) / sizeof(COLORS[0]);

int colorIndex = 0;
bool wasPressed = false;
bool wasDark = false;
unsigned long lastPressMs = 0;
unsigned long lastStatusMs = 0;

void showColor(int index) {
  colorIndex = index;
  analogWrite(RGB_RED_PIN, COLORS[index].red);
  analogWrite(RGB_GREEN_PIN, COLORS[index].green);
  analogWrite(RGB_BLUE_PIN, COLORS[index].blue);
}

// The switch connects the pin to GND when slid left; INPUT_PULLUP reads HIGH when slid right.
bool soundOn() {
  return digitalRead(SWITCH_PIN) == HIGH;
}

void beep(int hz, int ms) {
  if (soundOn()) tone(BUZZER_PIN, hz, ms);
}

// Converts the light sensor reading to lux (formula for the Wokwi photoresistor module).
float readLux() {
  const float GAMMA = 0.7;
  const float RL10 = 50;
  float volts = analogRead(LIGHT_PIN) / 1024.0 * 5;
  float resistance = 2000 * volts / (1 - volts / 5);
  return pow(RL10 * 1e3 * pow(10, GAMMA) / resistance, 1 / GAMMA);
}

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(SWITCH_PIN, INPUT_PULLUP);
  pinMode(KNOB_LED_PIN, OUTPUT);
  pinMode(RGB_RED_PIN, OUTPUT);
  pinMode(RGB_GREEN_PIN, OUTPUT);
  pinMode(RGB_BLUE_PIN, OUTPUT);
  pinMode(NIGHT_LED_PIN, OUTPUT);
  showColor(0);
  Serial.println("Simulator demo ready. Send r, g, b, w or x to set the RGB LED.");
}

void loop() {
  // 1. Knob -> LED brightness. analogRead gives 0-1023, analogWrite takes 0-255.
  int knob = analogRead(KNOB_PIN);
  int brightness = map(knob, 0, 1023, 0, 255);
  analogWrite(KNOB_LED_PIN, brightness);

  // 2. Button -> next color. Pressed reads LOW; ignore bounces within 50 ms.
  bool pressed = digitalRead(BUTTON_PIN) == LOW;
  if (pressed && !wasPressed && millis() - lastPressMs > 50) {
    lastPressMs = millis();
    showColor((colorIndex + 1) % COLOR_COUNT);
    beep(880, 80);
  }
  wasPressed = pressed;

  // 3. Light sensor -> night light, with a low beep when it gets dark.
  float lux = readLux();
  bool dark = lux < DARK_LUX;
  digitalWrite(NIGHT_LED_PIN, dark ? HIGH : LOW);
  if (dark && !wasDark) beep(440, 200);
  wasDark = dark;

  // 4. Serial commands: one letter picks a color.
  if (Serial.available() > 0) {
    char command = Serial.read();
    const char *letters = "rgbwx";
    const int colorFor[] = {0, 1, 2, 4, 5};
    for (int i = 0; i < 5; i++) {
      if (command == letters[i]) showColor(colorFor[i]);
    }
  }

  // 5. Status line every 500 ms.
  if (millis() - lastStatusMs >= 500) {
    lastStatusMs = millis();
    Serial.print("knob=");
    Serial.print(knob);
    Serial.print(" led=");
    Serial.print(brightness);
    Serial.print(" lux=");
    Serial.print(lux, 0);
    Serial.print(dark ? " (dark)" : "");
    Serial.print(" color=");
    Serial.print(COLORS[colorIndex].name);
    Serial.print(" sound=");
    Serial.println(soundOn() ? "on" : "off");
  }
}
`;

/** Wokwi diagram.json for STARTER_SIM_DEMO: an Uno with one of each simulator part. */
export const STARTER_SIM_DEMO_DIAGRAM = `{
  "version": 1,
  "author": "embed-ide",
  "editor": "wokwi",
  "parts": [
    {"type":"wokwi-arduino-uno","id":"uno","top":0,"left":0,"attrs":{}},
    {"type":"wokwi-led","id":"night","top":-105,"left":-55,"attrs":{"color":"green","label":"D13"}},
    {"type":"wokwi-buzzer","id":"bz1","top":-135,"left":5,"attrs":{}},
    {"type":"wokwi-rgb-led","id":"rgb1","top":-130,"left":95,"attrs":{}},
    {"type":"wokwi-led","id":"knobled","top":-105,"left":165,"attrs":{"color":"yellow","label":"D5"}},
    {"type":"wokwi-slide-switch","id":"sw1","top":-90,"left":225,"attrs":{}},
    {"type":"wokwi-pushbutton","id":"btn1","top":-95,"left":285,"attrs":{"color":"blue","label":"D2"}},
    {"type":"wokwi-photoresistor-sensor","id":"ldr1","top":250,"left":-10,"attrs":{"lux":"500"}},
    {"type":"wokwi-potentiometer","id":"pot1","top":245,"left":240,"attrs":{"value":"512"}}
  ],
  "connections": [
    ["night:A","uno:13","green",[]],
    ["night:C","uno:GND.1","black",[]],
    ["bz1:2","uno:12","gold",[]],
    ["bz1:1","uno:GND.1","black",[]],
    ["rgb1:R","uno:10","red",[]],
    ["rgb1:G","uno:9","green",[]],
    ["rgb1:B","uno:6","blue",[]],
    ["rgb1:COM","uno:GND.1","black",[]],
    ["knobled:A","uno:5","green",[]],
    ["knobled:C","uno:GND.1","black",[]],
    ["sw1:2","uno:4","violet",[]],
    ["sw1:1","uno:GND.1","black",[]],
    ["btn1:1.l","uno:2","orange",[]],
    ["btn1:2.l","uno:GND.1","black",[]],
    ["ldr1:AO","uno:A0","orange",[]],
    ["ldr1:VCC","uno:5V","red",[]],
    ["ldr1:GND","uno:GND.2","black",[]],
    ["pot1:SIG","uno:A1","blue",[]],
    ["pot1:VCC","uno:5V","red",[]],
    ["pot1:GND","uno:GND.3","black",[]]
  ]
}
`;

/** LiquidCrystal_I2C Hello World; pairs with STARTER_LCD_HELLO_DIAGRAM. */
export const STARTER_LCD_HELLO = `/*
  I2C 16x2 LCD (PCF8574 backpack at 0x27).
  Install LiquidCrystal_I2C from the Library Manager, then Verify and Run.
*/

#include <Wire.h>
#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);

void setup() {
  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);
  lcd.print("Hello, I2C LCD!");
  lcd.setCursor(0, 1);
  lcd.print("embed-ide sim");
  lcd.cursor();
}

void loop() {}
`;

/** Wokwi diagram.json for STARTER_LCD_HELLO: Uno with an I2C 16x2 LCD at 0x27. */
export const STARTER_LCD_HELLO_DIAGRAM = `{
  "version": 1,
  "author": "embed-ide",
  "editor": "wokwi",
  "parts": [
    {"type":"wokwi-arduino-uno","id":"uno","top":0,"left":0,"attrs":{}},
    {"type":"wokwi-lcd1602","id":"lcd1","top":-155,"left":-14,"attrs":{"pins":"i2c","address":"0x27"}}
  ],
  "connections": [
    ["lcd1:GND","uno:GND.1","black",[]],
    ["lcd1:VCC","uno:5V","red",[]],
    ["lcd1:SDA","uno:A4","blue",[]],
    ["lcd1:SCL","uno:A5","yellow",[]]
  ]
}
`;

/** Adafruit_SSD1306 Hello World; pairs with STARTER_OLED_HELLO_DIAGRAM. */
export const STARTER_OLED_HELLO = `/*
  I2C 128x64 OLED (SSD1306 at 0x3C).
  Install Adafruit SSD1306 (and its Adafruit GFX dependency) from the Library Manager,
  then Verify and Run.
*/

#include <Wire.h>
#include <Adafruit_SSD1306.h>
#include <Adafruit_GFX.h>

#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_RESET -1

Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, OLED_RESET);

void setup() {
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(6, 2);
  display.println("Hello, OLED!");
  display.setTextSize(2);
  display.setCursor(6, 20);
  display.println("embed-ide");
  display.setTextSize(1);
  display.setCursor(6, 48);
  display.println("SSD1306 128x64");
  display.drawRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT, SSD1306_WHITE);
  display.display();
}

void loop() {}
`;

/** Wokwi diagram.json for STARTER_OLED_HELLO: Uno with an SSD1306 OLED at 0x3C. */
export const STARTER_OLED_HELLO_DIAGRAM = `{
  "version": 1,
  "author": "embed-ide",
  "editor": "wokwi",
  "parts": [
    {"type":"wokwi-arduino-uno","id":"uno","top":0,"left":0,"attrs":{}},
    {"type":"wokwi-ssd1306","id":"oled1","top":-150,"left":40,"attrs":{"address":"0x3c"}}
  ],
  "connections": [
    ["oled1:GND","uno:GND.1","black",[]],
    ["oled1:VIN","uno:5V","red",[]],
    ["oled1:DATA","uno:A4","blue",[]],
    ["oled1:CLK","uno:A5","yellow",[]]
  ]
}
`;

export const STARTER_README = `# embed-ide Starter Workspace

Built-in sketches ready to compile and flash over Web Serial:

- \`blink-avr/blink-avr.ino\` — Arduino Uno / Nano (\`arduino:avr:uno\`)
- \`blink-esp32/blink-esp32.ino\` — ESP32 Dev Module / S3 / C3 (\`esp32:esp32:esp32\`)
- \`simulator-demo/simulator-demo.ino\` — Arduino Uno with LEDs, an RGB LED, a button, a switch, a knob, a light sensor and a buzzer. Open it and press **Run** in the Simulator tab; no board needed.
- \`lcd-hello/lcd-hello.ino\` — I2C 16x2 LCD at 0x27. Press **Verify**; **Find library** installs LiquidCrystal_I2C, then Run in the Simulator tab.
- \`oled-hello/oled-hello.ino\` — I2C 128x64 SSD1306 OLED at 0x3C. Press **Verify**; **Find library** installs Adafruit SSD1306 and Adafruit GFX, then Run in the Simulator tab.

Click **Open Folder** in the top bar anytime to mount a local project directory from your machine.
`;

export class PreviewStarterWorkspace implements EditableWorkspace {
  readonly id = "starter:blink";
  readonly label = "Examples";
  readonly isLocal = false;
  readonly #files = new Map<string, string>([
    ["/README.md", STARTER_README],
    ["/blink-avr/blink-avr.ino", STARTER_BLINK_AVR],
    ["/blink-esp32/blink-esp32.ino", STARTER_BLINK_ESP32],
    ["/simulator-demo/simulator-demo.ino", STARTER_SIM_DEMO],
    ["/simulator-demo/diagram.json", STARTER_SIM_DEMO_DIAGRAM],
    ["/lcd-hello/lcd-hello.ino", STARTER_LCD_HELLO],
    ["/lcd-hello/diagram.json", STARTER_LCD_HELLO_DIAGRAM],
    ["/oled-hello/oled-hello.ino", STARTER_OLED_HELLO],
    ["/oled-hello/diagram.json", STARTER_OLED_HELLO_DIAGRAM],
  ]);
  readonly #dirs = new Set<string>([
    "/",
    "/blink-avr",
    "/blink-esp32",
    "/simulator-demo",
    "/lcd-hello",
    "/oled-hello",
  ]);

  async listTree(): Promise<WorkspaceEntry[]> {
    const walk = (dirPath: string): WorkspaceEntry[] => {
      const childDirs = new Map<string, WorkspaceEntry>();
      const childFiles: WorkspaceEntry[] = [];
      const prefix = dirPath === "/" ? "/" : `${dirPath}/`;

      for (const dir of this.#dirs) {
        if (dir === "/" || dir === dirPath || !dir.startsWith(prefix)) continue;
        const rest = dir.slice(prefix.length);
        if (!rest.includes("/")) {
          childDirs.set(dir, {
            path: dir,
            name: rest,
            type: "dir",
            children: walk(dir),
          });
        }
      }

      for (const filePath of this.#files.keys()) {
        if (!filePath.startsWith(prefix)) continue;
        const rest = filePath.slice(prefix.length);
        if (!rest.includes("/")) {
          childFiles.push({
            path: filePath,
            name: rest,
            type: "file",
          });
        }
      }

      const sortedDirs = [...childDirs.values()].sort((a, b) => a.name.localeCompare(b.name));
      const sortedFiles = childFiles.sort((a, b) => a.name.localeCompare(b.name));
      return [...sortedDirs, ...sortedFiles];
    };

    return walk("/");
  }

  async readFileText(rawPath: string): Promise<string> {
    const normalized = normalizeWorkspacePath(rawPath);
    const content = this.#files.get(normalized);
    if (content === undefined) {
      throw new Error(`File not found: ${normalized}`);
    }
    return content;
  }

  async writeFileText(rawPath: string, content: string): Promise<void> {
    const normalized = normalizeWorkspacePath(rawPath);
    const parts = normalized.split("/").filter(Boolean);
    for (let i = 1; i < parts.length; i += 1) {
      this.#dirs.add(`/${parts.slice(0, i).join("/")}`);
    }
    this.#files.set(normalized, content);
  }

  async createFile(rawPath: string, content = ""): Promise<void> {
    await this.writeFileText(rawPath, content);
  }

  async createDir(rawPath: string): Promise<void> {
    const normalized = normalizeWorkspacePath(rawPath);
    const parts = normalized.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i += 1) {
      this.#dirs.add(`/${parts.slice(0, i).join("/")}`);
    }
  }

  async deletePath(rawPath: string): Promise<void> {
    const normalized = normalizeWorkspacePath(rawPath);
    if (normalized === "/") return;
    this.#files.delete(normalized);
    this.#dirs.delete(normalized);
    const prefix = `${normalized}/`;
    for (const key of this.#files.keys()) {
      if (key.startsWith(prefix)) this.#files.delete(key);
    }
    for (const dir of this.#dirs) {
      if (dir.startsWith(prefix)) this.#dirs.delete(dir);
    }
  }

  snapshotFiles(): ReadonlyMap<string, string> {
    return new Map(this.#files);
  }
}
