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

/**
 * Minimal Servo-compatible library (single servo on Timer1), so examples using
 * #include <Servo.h> compile with the shipped AVR toolchain image.
 */
export const STARTER_SERVO_LIBRARY_H = `// Servo.h - minimal single-servo Timer1 implementation (MIT).
#ifndef Servo_h
#define Servo_h

#include <Arduino.h>

class Servo {
 public:
  uint8_t attach(int pin);
  uint8_t attach(int pin, int minUs, int maxUs);
  void detach();
  void write(int angle);
  void writeMicroseconds(int us);
  int read();
  int readMicroseconds();
  bool attached();
};

#endif
`;

export const STARTER_SERVO_LIBRARY_CPP = `// Servo.cpp - minimal single-servo Timer1 PWM implementation (MIT).
// Timer1 runs in CTC mode at 2 MHz (0.5 us ticks); OCR1A alternates between
// the high pulse width and the rest of the 20 ms frame.
#include "Servo.h"
#include <avr/interrupt.h>

namespace {
const uint16_t FRAME_TICKS = 40000;  // 20 ms at 2 MHz
uint8_t servoPin = 255;
int servoMinUs = 544;
int servoMaxUs = 2400;
int lastAngle = 0;
int lastUs = 1500;
volatile uint16_t pulseTicks = 3000;  // 1500 us
volatile bool pulseHigh = false;
volatile bool active = false;
}

ISR(TIMER1_COMPA_vect) {
  if (!active) {
    TIMSK1 &= ~_BV(OCIE1A);
    return;
  }
  uint8_t mask = digitalPinToBitMask(servoPin);
  volatile uint8_t* out = portOutputRegister(digitalPinToPort(servoPin));
  if (pulseHigh) {
    *out &= ~mask;
    pulseHigh = false;
    OCR1A = FRAME_TICKS - pulseTicks;
  } else {
    *out |= mask;
    pulseHigh = true;
    OCR1A = pulseTicks;
  }
}

uint8_t Servo::attach(int pin) {
  return attach(pin, 544, 2400);
}

uint8_t Servo::attach(int pin, int minUs, int maxUs) {
  if (pin < 2 || pin > 19) return 0;
  detach();
  servoPin = (uint8_t)pin;
  servoMinUs = minUs;
  servoMaxUs = maxUs;
  lastAngle = 0;
  lastUs = 1500;
  pulseTicks = 3000;
  pinMode(pin, OUTPUT);
  uint8_t mask = digitalPinToBitMask(pin);
  volatile uint8_t* out = portOutputRegister(digitalPinToPort(pin));
  uint8_t oldSREG = SREG;
  cli();
  *out |= mask;
  pulseHigh = true;
  active = true;
  TCCR1A = 0;
  TCCR1B = _BV(WGM12) | _BV(CS11);
  TCNT1 = 0;
  OCR1A = pulseTicks;
  TIFR1 = _BV(OCF1A);
  TIMSK1 |= _BV(OCIE1A);
  SREG = oldSREG;
  return 1;
}

void Servo::detach() {
  if (!active && servoPin == 255) return;
  TIMSK1 &= ~_BV(OCIE1A);
  uint8_t oldSREG = SREG;
  cli();
  active = false;
  pulseHigh = false;
  SREG = oldSREG;
  if (servoPin != 255) digitalWrite(servoPin, LOW);
  servoPin = 255;
}

void Servo::write(int angle) {
  if (angle < 0) angle = 0;
  if (angle > 180) angle = 180;
  lastAngle = angle;
  long us = servoMinUs + ((long)(servoMaxUs - servoMinUs) * angle) / 180;
  writeMicroseconds((int)us);
}

void Servo::writeMicroseconds(int us) {
  if (us < servoMinUs) us = servoMinUs;
  if (us > servoMaxUs) us = servoMaxUs;
  lastUs = us;
  uint16_t ticks = (uint16_t)(us * 2);
  uint8_t oldSREG = SREG;
  cli();
  pulseTicks = ticks;
  SREG = oldSREG;
}

int Servo::read() { return lastAngle; }
int Servo::readMicroseconds() { return lastUs; }
bool Servo::attached() { return active; }
`;

/** Servo sweep example: Servo.h on Timer1 out of D9. */
export const STARTER_SERVO_SWEEP = `/*
  Servo sweep: Servo.h drives a servo on D9 (PWM, Timer1).
  Open the Simulator tab and press Run: the horn sweeps 0-180 degrees.
*/
#include <Servo.h>

const int SERVO_PIN = 9;
Servo servo;

void setup() {
  Serial.begin(115200);
  servo.attach(SERVO_PIN);
  Serial.println("Servo sweep ready");
}

void loop() {
  for (int angle = 0; angle <= 180; angle += 2) {
    servo.write(angle);
    if (angle % 30 == 0) {
      Serial.print("angle=");
      Serial.println(angle);
    }
    delay(15);
  }
  for (int angle = 180; angle >= 0; angle -= 2) {
    servo.write(angle);
    if (angle % 30 == 0) {
      Serial.print("angle=");
      Serial.println(angle);
    }
    delay(15);
  }
}
`;

/** Wokwi diagram.json for STARTER_SERVO_SWEEP: Uno with a servo on D9. */
export const STARTER_SERVO_SWEEP_DIAGRAM = `{
  "version": 1,
  "author": "embed-ide",
  "editor": "wokwi",
  "parts": [
    {"type":"wokwi-arduino-uno","id":"uno","top":0,"left":0,"attrs":{}},
    {"type":"wokwi-servo","id":"servo1","top":-145,"left":260,"attrs":{}}
  ],
  "connections": [
    ["servo1:PWM","uno:9","orange",[]],
    ["servo1:V+","uno:5V","red",[]],
    ["servo1:GND","uno:GND.1","black",[]]
  ]
}
`;

/** 7-segment counter example: segments A-G and DP on D2-D9, common cathode. */
export const STARTER_SEVEN_SEGMENT_COUNTER = `/*
  7-segment counter: a common-cathode single digit on D2-D9.
  A-DP are wired to D2-D9 in order; COM is wired to GND.
  Open the Simulator tab and press Run: the display counts 0-9.
*/
const int SEGMENT_COUNT = 8;
const int SEGMENT_PINS[SEGMENT_COUNT] = {2, 3, 4, 5, 6, 7, 8, 9}; // A B C D E F G DP

const byte DIGIT_SEGMENTS[10][SEGMENT_COUNT] = {
  // A B C D E F G DP
  {1, 1, 1, 1, 1, 1, 0, 0}, // 0
  {0, 1, 1, 0, 0, 0, 0, 0}, // 1
  {1, 1, 0, 1, 1, 0, 1, 0}, // 2
  {1, 1, 1, 1, 0, 0, 1, 0}, // 3
  {0, 1, 1, 0, 0, 1, 1, 0}, // 4
  {1, 0, 1, 1, 0, 1, 1, 0}, // 5
  {1, 0, 1, 1, 1, 1, 1, 0}, // 6
  {1, 1, 1, 0, 0, 0, 0, 0}, // 7
  {1, 1, 1, 1, 1, 1, 1, 0}, // 8
  {1, 1, 1, 1, 0, 1, 1, 0}, // 9
};

void showDigit(int digit) {
  for (int i = 0; i < SEGMENT_COUNT; i++) {
    digitalWrite(SEGMENT_PINS[i], DIGIT_SEGMENTS[digit][i] ? HIGH : LOW);
  }
}

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < SEGMENT_COUNT; i++) {
    pinMode(SEGMENT_PINS[i], OUTPUT);
  }
  Serial.println("7-segment counter ready");
}

void loop() {
  for (int digit = 0; digit <= 9; digit++) {
    showDigit(digit);
    Serial.print("digit=");
    Serial.println(digit);
    delay(500);
  }
}
`;

/** Wokwi diagram.json for STARTER_SEVEN_SEGMENT_COUNTER. */
export const STARTER_SEVEN_SEGMENT_COUNTER_DIAGRAM = `{
  "version": 1,
  "author": "embed-ide",
  "editor": "wokwi",
  "parts": [
    {"type":"wokwi-arduino-uno","id":"uno","top":0,"left":0,"attrs":{}},
    {"type":"wokwi-7segment","id":"seg1","top":-110,"left":120,"attrs":{"digits":"1"}}
  ],
  "connections": [
    ["seg1:A","uno:2","red",[]],
    ["seg1:B","uno:3","orange",[]],
    ["seg1:C","uno:4","yellow",[]],
    ["seg1:D","uno:5","green",[]],
    ["seg1:E","uno:6","blue",[]],
    ["seg1:F","uno:7","violet",[]],
    ["seg1:G","uno:8","grey",[]],
    ["seg1:DP","uno:9","white",[]],
    ["seg1:COM.1","uno:GND.1","black",[]],
    ["seg1:COM.2","uno:GND.1","black",[]]
  ]
}
`;

/** Ultrasonic distance example: HC-SR04 on TRIG D9, ECHO D10. */
export const STARTER_ULTRASONIC_DISTANCE = `/*
  Ultrasonic distance: HC-SR04 with TRIG on D9 and ECHO on D10.
  Open the Simulator tab, set a distance with the slider under Parts, and press Run.
  distance is printed in the Serial Monitor (echo time = distance x 58 us).
*/
const int TRIG_PIN = 9;
const int ECHO_PIN = 10;

void setup() {
  Serial.begin(115200);
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  digitalWrite(TRIG_PIN, LOW);
  Serial.println("Ultrasonic distance ready");
}

void loop() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);

  unsigned long duration = pulseIn(ECHO_PIN, HIGH, 30000);
  float distanceCm = duration / 58.0;

  Serial.print("distance=");
  Serial.print(distanceCm, 1);
  Serial.println(" cm");
  delay(500);
}
`;

/** Wokwi diagram.json for STARTER_ULTRASONIC_DISTANCE. */
export const STARTER_ULTRASONIC_DISTANCE_DIAGRAM = `{
  "version": 1,
  "author": "embed-ide",
  "editor": "wokwi",
  "parts": [
    {"type":"wokwi-arduino-uno","id":"uno","top":0,"left":0,"attrs":{}},
    {"type":"wokwi-hc-sr04","id":"us1","top":-145,"left":90,"attrs":{"distance":"50"}}
  ],
  "connections": [
    ["us1:VCC","uno:5V","red",[]],
    ["us1:TRIG","uno:9","yellow",[]],
    ["us1:ECHO","uno:10","blue",[]],
    ["us1:GND","uno:GND.1","black",[]]
  ]
}
`;

export const STARTER_README = `# embed-ide Starter Workspace

Built-in sketches ready to compile and flash over Web Serial:

- \`blink-avr/blink-avr.ino\` — Arduino Uno / Nano (\`arduino:avr:uno\`)
- \`blink-esp32/blink-esp32.ino\` — ESP32 Dev Module / S3 / C3 (\`esp32:esp32:esp32\`)
- \`simulator-demo/simulator-demo.ino\` — Arduino Uno with LEDs, an RGB LED, a button, a switch, a knob, a light sensor and a buzzer. Open it and press **Run** in the Simulator tab; no board needed.
- \`servo-sweep/servo-sweep.ino\` — Servo sweep on D9 (Servo.h).
- \`seven-segment-counter/seven-segment-counter.ino\` — 7-segment display counting 0-9 on D2-D9.
- \`ultrasonic-distance/ultrasonic-distance.ino\` — HC-SR04 distance sensor on D9/D10, printed in the Serial Monitor.
- \`libraries/Servo\` — minimal Servo library (single servo on Timer1) used by the Servo example.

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
    ["/servo-sweep/servo-sweep.ino", STARTER_SERVO_SWEEP],
    ["/servo-sweep/diagram.json", STARTER_SERVO_SWEEP_DIAGRAM],
    ["/seven-segment-counter/seven-segment-counter.ino", STARTER_SEVEN_SEGMENT_COUNTER],
    ["/seven-segment-counter/diagram.json", STARTER_SEVEN_SEGMENT_COUNTER_DIAGRAM],
    ["/ultrasonic-distance/ultrasonic-distance.ino", STARTER_ULTRASONIC_DISTANCE],
    ["/ultrasonic-distance/diagram.json", STARTER_ULTRASONIC_DISTANCE_DIAGRAM],
    ["/libraries/Servo/Servo.h", STARTER_SERVO_LIBRARY_H],
    ["/libraries/Servo/Servo.cpp", STARTER_SERVO_LIBRARY_CPP],
  ]);
  readonly #dirs = new Set<string>([
    "/",
    "/blink-avr",
    "/blink-esp32",
    "/simulator-demo",
    "/servo-sweep",
    "/seven-segment-counter",
    "/ultrasonic-distance",
    "/libraries",
    "/libraries/Servo",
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
