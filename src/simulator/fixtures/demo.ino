/*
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
