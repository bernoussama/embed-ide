import { MemoryFs } from "unkernel/web";
import { normalizeWorkspacePath, type WorkspaceBackend, type WorkspaceEntry } from "./workspace.ts";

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

export const STARTER_README = `# embed-ide Starter Workspace

Built-in sketches ready to compile and flash over Web Serial:

- \`blink-avr/blink-avr.ino\` — Arduino Uno / Nano (\`arduino:avr:uno\`)
- \`blink-esp32/blink-esp32.ino\` — ESP32 Dev Module / S3 / C3 (\`esp32:esp32:esp32\`)

Click **Open Folder** in the top bar anytime to mount a local project directory from your machine.
`;

export class StarterWorkspaceBackend implements WorkspaceBackend {
  readonly id = "starter:blink";
  readonly label = "Starter Sketches (In-Memory)";
  readonly isLocal = false;
  readonly fs: MemoryFs;

  constructor() {
    this.fs = new MemoryFs({
      "README.md": STARTER_README,
      "blink-avr": {
        "blink-avr.ino": STARTER_BLINK_AVR,
      },
      "blink-esp32": {
        "blink-esp32.ino": STARTER_BLINK_ESP32,
      },
    });
  }

  async listTree(): Promise<WorkspaceEntry[]> {
    const walk = (dirPath: string): WorkspaceEntry[] => {
      const entries = this.fs.readdir(dirPath);
      const sorted = [...entries].sort((a, b) => {
        if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      return sorted.map((entry) => {
        const childPath = dirPath === "/" ? `/${entry.name}` : `${dirPath}/${entry.name}`;
        if (entry.type === "dir") {
          return {
            path: childPath,
            name: entry.name,
            type: "dir",
            children: walk(childPath),
          };
        }
        return {
          path: childPath,
          name: entry.name,
          type: "file",
        };
      });
    };
    return walk("/");
  }

  async readFileText(rawPath: string): Promise<string> {
    return this.fs.readText(normalizeWorkspacePath(rawPath));
  }

  async writeFileText(rawPath: string, content: string): Promise<void> {
    this.fs.writeFile(normalizeWorkspacePath(rawPath), content);
  }

  async createFile(rawPath: string, content = ""): Promise<void> {
    this.fs.writeFile(normalizeWorkspacePath(rawPath), content);
  }

  async createDir(rawPath: string): Promise<void> {
    this.fs.mkdirp(normalizeWorkspacePath(rawPath));
  }

  async deletePath(rawPath: string): Promise<void> {
    this.fs.rm(normalizeWorkspacePath(rawPath), { recursive: true, force: true });
  }

  watch(onChange: (paths: string[]) => void): () => void {
    return this.fs.onChange((change) => {
      onChange([change.path]);
    });
  }
}
