// Prints a tick every second with the A0 reading, echoes received bytes, mirrors button D2 (pull-up) to D13.
unsigned long last = 0;
unsigned n = 0;
void setup() {
  Serial.begin(9600);
  pinMode(2, INPUT_PULLUP);
  pinMode(13, OUTPUT);
  Serial.println("hello from avr");
}
void loop() {
  digitalWrite(13, digitalRead(2) == LOW);
  while (Serial.available()) {
    Serial.print("rx:");
    Serial.println((char)Serial.read());
  }
  if (millis() - last >= 1000) {
    last += 1000;
    Serial.print("tick ");
    Serial.print(n++);
    Serial.print(" A0=");
    Serial.println(analogRead(A0));
  }
}
