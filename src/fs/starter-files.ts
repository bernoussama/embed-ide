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
  The NeoPixel ring (D7) is not driven by this sketch; see neopixel-rainbow.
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
    {"type":"wokwi-potentiometer","id":"pot1","top":245,"left":240,"attrs":{"value":"512"}},
    {"type":"wokwi-led-ring","id":"ring1","top":-270,"left":90,"attrs":{"pixels":"8"}}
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
    ["pot1:GND","uno:GND.3","black",[]],
    ["ring1:DIN","uno:7","green",[]],
    ["ring1:GND","uno:GND.1","black",[]],
    ["ring1:VCC","uno:5V","red",[]]
  ]
}
`;

export const STARTER_NEOPIXEL_RAINBOW = `/*
  NeoPixel rainbow: an 8-pixel WS2812B ring on D6.
  Open the Simulator tab (right sidebar) and press Run.

  This sketch uses the Adafruit NeoPixel library. embed-ide installs it
  automatically the first time you press Verify.
*/
#include <Adafruit_NeoPixel.h>

const int PIXEL_PIN = 6;
const int PIXEL_COUNT = 8;

Adafruit_NeoPixel ring(PIXEL_COUNT, PIXEL_PIN, NEO_GRB + NEO_KHZ800);

void setup() {
  Serial.begin(115200);
  ring.begin();
  ring.setBrightness(96);
  ring.show();
  Serial.println("NeoPixel rainbow ready");
}

void loop() {
  uint32_t offset = millis() * 4;
  for (int i = 0; i < PIXEL_COUNT; i++) {
    uint16_t hue = (uint16_t)(offset + (uint32_t)i * 65536UL / PIXEL_COUNT);
    ring.setPixelColor(i, ring.ColorHSV(hue, 255, 255));
  }
  ring.show();
  delay(20);
}
`;

/** Wokwi diagram.json for STARTER_NEOPIXEL_RAINBOW: an 8-pixel ring on D6. */
export const STARTER_NEOPIXEL_RAINBOW_DIAGRAM = `{
  "version": 1,
  "author": "embed-ide",
  "editor": "wokwi",
  "parts": [
    {"type":"wokwi-arduino-uno","id":"uno","top":0,"left":0,"attrs":{}},
    {"type":"wokwi-led-ring","id":"ring1","top":-160,"left":80,"attrs":{"pixels":"8","label":"D6"}}
  ],
  "connections": [
    ["ring1:DIN","uno:6","green",[]],
    ["ring1:GND","uno:GND.1","black",[]],
    ["ring1:VCC","uno:5V","red",[]]
  ]
}
`;

/** Traffic light sketch: red -> yellow -> green on D4, D3 and D2. */
export const STARTER_TRAFFIC_LIGHT = `/*
  Traffic light: cycles red -> yellow -> green on three LEDs.

  Wiring: red LED on D4, yellow LED on D3, green LED on D2.
  Each LED's cathode goes to GND. Open the Simulator tab and press Run.
*/

const int RED_PIN = 4;
const int YELLOW_PIN = 3;
const int GREEN_PIN = 2;

// Shortened timings so a full cycle takes 4.5 seconds in the simulator.
const unsigned long RED_MS = 2000;
const unsigned long YELLOW_MS = 500;
const unsigned long GREEN_MS = 2000;

// Light exactly one LED.
void showLight(int activePin) {
  digitalWrite(RED_PIN, activePin == RED_PIN ? HIGH : LOW);
  digitalWrite(YELLOW_PIN, activePin == YELLOW_PIN ? HIGH : LOW);
  digitalWrite(GREEN_PIN, activePin == GREEN_PIN ? HIGH : LOW);
}

void setup() {
  pinMode(RED_PIN, OUTPUT);
  pinMode(YELLOW_PIN, OUTPUT);
  pinMode(GREEN_PIN, OUTPUT);
  Serial.begin(115200);
  Serial.println("Traffic light ready");
}

void loop() {
  showLight(RED_PIN);
  Serial.println("Red");
  delay(RED_MS);

  showLight(YELLOW_PIN);
  Serial.println("Yellow");
  delay(YELLOW_MS);

  showLight(GREEN_PIN);
  Serial.println("Green");
  delay(GREEN_MS);
}
`;

export const STARTER_TRAFFIC_LIGHT_DIAGRAM = `{
  "version": 1,
  "author": "embed-ide",
  "editor": "wokwi",
  "parts": [
    {"type":"wokwi-arduino-uno","id":"uno","top":0,"left":0,"attrs":{}},
    {"type":"wokwi-led","id":"red","top":-110,"left":70,"attrs":{"color":"red","label":"D4"}},
    {"type":"wokwi-led","id":"yellow","top":-110,"left":135,"attrs":{"color":"yellow","label":"D3"}},
    {"type":"wokwi-led","id":"green","top":-110,"left":200,"attrs":{"color":"green","label":"D2"}}
  ],
  "connections": [
    ["red:A","uno:4","red",[]],
    ["red:C","uno:GND.1","black",[]],
    ["yellow:A","uno:3","yellow",[]],
    ["yellow:C","uno:GND.1","black",[]],
    ["green:A","uno:2","green",[]],
    ["green:C","uno:GND.1","black",[]]
  ]
}
`;

/** Button toggle with a millis()-based debounce between D2 and the D8 LED. */
export const STARTER_BUTTON_DEBOUNCE = `/*
  Button with debounce: press the button once to toggle the LED on or off.

  Wiring: pushbutton between D2 and GND (uses the internal pull-up),
  LED on D8 with its cathode to GND.

  The button is checked without delay(), so bouncing contacts are ignored
  after they settle for 50 ms.
*/

const int BUTTON_PIN = 2;
const int LED_PIN = 8;
const unsigned long DEBOUNCE_MS = 50;

int lastReading = HIGH;
int stableState = HIGH;
unsigned long lastChangeMs = 0;
bool ledOn = false;

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
  Serial.println("Button debounce ready. Press the button to toggle the LED.");
}

void loop() {
  // INPUT_PULLUP reads HIGH when released and LOW when pressed.
  int reading = digitalRead(BUTTON_PIN);

  // Every change restarts the debounce timer.
  if (reading != lastReading) {
    lastChangeMs = millis();
  }
  lastReading = reading;

  // Accept the new state only after it has stayed steady for 50 ms.
  if (millis() - lastChangeMs >= DEBOUNCE_MS && reading != stableState) {
    stableState = reading;

    if (stableState == LOW) {  // a fresh press
      ledOn = !ledOn;
      digitalWrite(LED_PIN, ledOn ? HIGH : LOW);
      Serial.println(ledOn ? "LED on" : "LED off");
    }
  }
}
`;

export const STARTER_BUTTON_DEBOUNCE_DIAGRAM = `{
  "version": 1,
  "author": "embed-ide",
  "editor": "wokwi",
  "parts": [
    {"type":"wokwi-arduino-uno","id":"uno","top":0,"left":0,"attrs":{}},
    {"type":"wokwi-led","id":"led1","top":-110,"left":120,"attrs":{"color":"green","label":"D8"}},
    {"type":"wokwi-pushbutton","id":"btn1","top":-95,"left":200,"attrs":{"color":"blue","label":"D2"}}
  ],
  "connections": [
    ["led1:A","uno:8","green",[]],
    ["led1:C","uno:GND.1","black",[]],
    ["btn1:1.l","uno:2","orange",[]],
    ["btn1:2.l","uno:GND.1","black",[]]
  ]
}
`;

/** Potentiometer on A0 dims a PWM LED on D9 and prints the readings to Serial. */
export const STARTER_POTENTIOMETER_DIMMER = `/*
  Potentiometer dimmer: turn the knob to change the LED brightness.

  Wiring: potentiometer signal to A0 (VCC to 5V, GND to GND),
  LED on PWM pin D9 (anode to D9, cathode to GND).

  analogRead returns 0-1023; analogWrite takes 0-255. map() converts between them.
*/

const int POT_PIN = A0;
const int LED_PIN = 9;

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  Serial.println("Potentiometer dimmer ready. Turn the knob to change brightness.");
}

void loop() {
  int potValue = analogRead(POT_PIN);               // 0..1023
  int brightness = map(potValue, 0, 1023, 0, 255);  // 0..255 PWM duty
  analogWrite(LED_PIN, brightness);

  Serial.print("Pot: ");
  Serial.print(potValue);
  Serial.print("  Brightness: ");
  Serial.println(brightness);
  delay(150);
}
`;

export const STARTER_POTENTIOMETER_DIMMER_DIAGRAM = `{
  "version": 1,
  "author": "embed-ide",
  "editor": "wokwi",
  "parts": [
    {"type":"wokwi-arduino-uno","id":"uno","top":0,"left":0,"attrs":{}},
    {"type":"wokwi-led","id":"led1","top":-110,"left":140,"attrs":{"color":"yellow","label":"D9"}},
    {"type":"wokwi-potentiometer","id":"pot1","top":250,"left":170,"attrs":{"value":"512"}}
  ],
  "connections": [
    ["led1:A","uno:9","green",[]],
    ["led1:C","uno:GND.1","black",[]],
    ["pot1:SIG","uno:A0","blue",[]],
    ["pot1:VCC","uno:5V","red",[]],
    ["pot1:GND","uno:GND.2","black",[]]
  ]
}
`;

/** Passive buzzer on D8 plays a short public-domain melody with tone(). */
export const STARTER_BUZZER_MELODY = `/*
  Buzzer melody: plays "Twinkle Twinkle Little Star" (traditional, public domain).

  Wiring: passive buzzer positive pin (2) to D8, negative pin (1) to GND.
  tone() generates a square wave at the requested frequency in Hz.
*/

const int BUZZER_PIN = 8;
const unsigned long NOTE_MS = 300;
const unsigned long PAUSE_MS = 50;

// Note frequencies in Hz (A4 = 440). The NOTE_ prefix avoids clashing with pin names.
const int NOTE_C4 = 262;
const int NOTE_D4 = 294;
const int NOTE_E4 = 330;
const int NOTE_F4 = 349;
const int NOTE_G4 = 392;
const int NOTE_A4 = 440;

const int MELODY[] = {
  NOTE_C4, NOTE_C4, NOTE_G4, NOTE_G4, NOTE_A4, NOTE_A4, NOTE_G4,
  NOTE_F4, NOTE_F4, NOTE_E4, NOTE_E4, NOTE_D4, NOTE_D4, NOTE_C4,
};
const int NOTE_COUNT = sizeof(MELODY) / sizeof(MELODY[0]);

void playNote(int frequency) {
  tone(BUZZER_PIN, frequency);
  delay(NOTE_MS);
  noTone(BUZZER_PIN);
  delay(PAUSE_MS);
}

void setup() {
  pinMode(BUZZER_PIN, OUTPUT);
  Serial.begin(115200);
  Serial.println("Buzzer melody ready");
}

void loop() {
  for (int i = 0; i < NOTE_COUNT; i++) {
    playNote(MELODY[i]);
  }
  delay(1000);
}
`;

export const STARTER_BUZZER_MELODY_DIAGRAM = `{
  "version": 1,
  "author": "embed-ide",
  "editor": "wokwi",
  "parts": [
    {"type":"wokwi-arduino-uno","id":"uno","top":0,"left":0,"attrs":{}},
    {"type":"wokwi-buzzer","id":"bz1","top":-135,"left":140,"attrs":{}}
  ],
  "connections": [
    ["bz1:2","uno:8","gold",[]],
    ["bz1:1","uno:GND.1","black",[]]
  ]
}
`;

/** Night light: light sensor on A0 drives a common-cathode RGB LED on D10, D9 and D6. */
export const STARTER_NIGHT_LIGHT = `/*
  Night light: when the room gets dark, the RGB LED turns on.

  Wiring: light sensor output (AO) to A0 (VCC to 5V, GND to GND),
  RGB LED red/green/blue channels to D10/D9/D6, common pin to GND.

  Drag the light level slider in the Simulator's Parts panel to make it
  lighter or darker. The sensor reads higher when it is darker.
*/

const int LIGHT_PIN = A0;
const int RED_PIN = 10;    // common-cathode RGB LED (PWM pins)
const int GREEN_PIN = 9;
const int BLUE_PIN = 6;

// Above this reading it counts as dark (about 60 lux for this sensor).
const int DARK_THRESHOLD = 600;

// Set the RGB LED color; each channel accepts 0-255.
void setColor(int red, int green, int blue) {
  analogWrite(RED_PIN, red);
  analogWrite(GREEN_PIN, green);
  analogWrite(BLUE_PIN, blue);
}

void setup() {
  Serial.begin(115200);
  pinMode(RED_PIN, OUTPUT);
  pinMode(GREEN_PIN, OUTPUT);
  pinMode(BLUE_PIN, OUTPUT);
  Serial.println("Night light ready. Drag the light slider to change the room.");
}

void loop() {
  int light = analogRead(LIGHT_PIN);
  bool isDark = light > DARK_THRESHOLD;

  // Soft warm white when it is dark; off in daylight.
  if (isDark) {
    setColor(255, 180, 80);
  } else {
    setColor(0, 0, 0);
  }

  Serial.print("Light: ");
  Serial.print(light);
  Serial.println(isDark ? " (dark, light on)" : " (bright, light off)");
  delay(250);
}
`;

export const STARTER_NIGHT_LIGHT_DIAGRAM = `{
  "version": 1,
  "author": "embed-ide",
  "editor": "wokwi",
  "parts": [
    {"type":"wokwi-arduino-uno","id":"uno","top":0,"left":0,"attrs":{}},
    {"type":"wokwi-rgb-led","id":"rgb1","top":-130,"left":145,"attrs":{}},
    {"type":"wokwi-photoresistor-sensor","id":"ldr1","top":250,"left":50,"attrs":{"lux":"500"}}
  ],
  "connections": [
    ["rgb1:R","uno:10","red",[]],
    ["rgb1:G","uno:9","green",[]],
    ["rgb1:B","uno:6","blue",[]],
    ["rgb1:COM","uno:GND.1","black",[]],
    ["ldr1:AO","uno:A0","orange",[]],
    ["ldr1:VCC","uno:5V","red",[]],
    ["ldr1:GND","uno:GND.2","black",[]]
  ]
}
`;

/** LiquidCrystal_I2C Hello World; pairs with STARTER_LCD_HELLO_DIAGRAM. */
export const STARTER_LCD_HELLO = `/*
  I2C 16x2 LCD (PCF8574 backpack at 0x27).
  embed-ide installs the LiquidCrystal_I2C library the first time you press Verify.
  Then open the Simulator tab and press Run.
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
  embed-ide installs Adafruit SSD1306 and Adafruit GFX the first time you press Verify.
  Then open the Simulator tab and press Run.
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

/** Servo sweep example: Servo.h drives a servo on D9. */
export const STARTER_SERVO_SWEEP = `/*
  Servo sweep: drives a servo on D9.
  Uses the Servo library. embed-ide installs it automatically for this example.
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
- \`traffic-light/traffic-light.ino\` — three LEDs cycling red, yellow and green.
- \`button-debounce/button-debounce.ino\` — pushbutton toggles an LED with a debounced \`millis()\` check.
- \`potentiometer-dimmer/potentiometer-dimmer.ino\` — knob dims an LED with \`analogWrite\` and prints values to Serial.
- \`buzzer-melody/buzzer-melody.ino\` — passive buzzer plays a short melody with \`tone()\`.
- \`night-light/night-light.ino\` — light sensor turns on an RGB LED when the room goes dark.
- \`neopixel-rainbow/neopixel-rainbow.ino\` — 8-pixel NeoPixel ring on D6 showing a rainbow. The Adafruit NeoPixel library installs automatically on first Verify.
- \`lcd-hello/lcd-hello.ino\` — I2C 16x2 LCD at 0x27. The LiquidCrystal_I2C library installs automatically on first Verify.
- \`oled-hello/oled-hello.ino\` — I2C 128x64 SSD1306 OLED at 0x3C. Adafruit SSD1306 and Adafruit GFX install automatically on first Verify.
- \`servo-sweep/servo-sweep.ino\` — Servo sweep on D9 (Servo library).
- \`seven-segment-counter/seven-segment-counter.ino\` — 7-segment display counting 0-9 on D2-D9.
- \`ultrasonic-distance/ultrasonic-distance.ino\` — HC-SR04 distance sensor on D9/D10, printed in the Serial Monitor.

Each simulator example folder includes its own \`diagram.json\`: open the sketch, then open the Simulator tab and click **Run**. After you edit a sketch, **Run** builds it first.

Click **Open Folder** in the top bar anytime to mount a local project directory from your machine.
`;

/** Sketch and diagram for each simulator example folder. */
export const STARTER_SIMULATOR_EXAMPLES = [
  { dir: "simulator-demo", sketch: STARTER_SIM_DEMO, diagram: STARTER_SIM_DEMO_DIAGRAM },
  { dir: "traffic-light", sketch: STARTER_TRAFFIC_LIGHT, diagram: STARTER_TRAFFIC_LIGHT_DIAGRAM },
  {
    dir: "button-debounce",
    sketch: STARTER_BUTTON_DEBOUNCE,
    diagram: STARTER_BUTTON_DEBOUNCE_DIAGRAM,
  },
  {
    dir: "potentiometer-dimmer",
    sketch: STARTER_POTENTIOMETER_DIMMER,
    diagram: STARTER_POTENTIOMETER_DIMMER_DIAGRAM,
  },
  { dir: "buzzer-melody", sketch: STARTER_BUZZER_MELODY, diagram: STARTER_BUZZER_MELODY_DIAGRAM },
  { dir: "night-light", sketch: STARTER_NIGHT_LIGHT, diagram: STARTER_NIGHT_LIGHT_DIAGRAM },
  {
    dir: "neopixel-rainbow",
    sketch: STARTER_NEOPIXEL_RAINBOW,
    diagram: STARTER_NEOPIXEL_RAINBOW_DIAGRAM,
  },
  { dir: "lcd-hello", sketch: STARTER_LCD_HELLO, diagram: STARTER_LCD_HELLO_DIAGRAM },
  { dir: "oled-hello", sketch: STARTER_OLED_HELLO, diagram: STARTER_OLED_HELLO_DIAGRAM },
  { dir: "servo-sweep", sketch: STARTER_SERVO_SWEEP, diagram: STARTER_SERVO_SWEEP_DIAGRAM },
  {
    dir: "seven-segment-counter",
    sketch: STARTER_SEVEN_SEGMENT_COUNTER,
    diagram: STARTER_SEVEN_SEGMENT_COUNTER_DIAGRAM,
  },
  {
    dir: "ultrasonic-distance",
    sketch: STARTER_ULTRASONIC_DISTANCE,
    diagram: STARTER_ULTRASONIC_DISTANCE_DIAGRAM,
  },
] as const;

/** All built-in files, keyed by workspace path. */
export const STARTER_FILES: ReadonlyMap<string, string> = new Map<string, string>([
  ["/README.md", STARTER_README],
  ["/blink-avr/blink-avr.ino", STARTER_BLINK_AVR],
  ["/blink-esp32/blink-esp32.ino", STARTER_BLINK_ESP32],
  ...STARTER_SIMULATOR_EXAMPLES.flatMap((example): Array<[string, string]> => [
    [`/${example.dir}/${example.dir}.ino`, example.sketch],
    [`/${example.dir}/diagram.json`, example.diagram],
  ]),
]);

/** Workspace id of the built-in examples, in preview and once the VM mounts them. */
export const STARTER_WORKSPACE_ID = "starter:blink";

export class PreviewStarterWorkspace implements EditableWorkspace {
  readonly id = STARTER_WORKSPACE_ID;
  readonly label = "Examples";
  readonly isLocal = false;
  readonly #files = new Map<string, string>(STARTER_FILES);
  readonly #dirs = new Set<string>([
    "/",
    "/blink-avr",
    "/blink-esp32",
    ...STARTER_SIMULATOR_EXAMPLES.map((example) => `/${example.dir}`),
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
