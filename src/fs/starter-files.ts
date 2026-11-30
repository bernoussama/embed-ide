import { normalizeWorkspacePath, type EditableWorkspace, type WorkspaceEntry } from "./workspace.ts";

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

export class PreviewStarterWorkspace implements EditableWorkspace {
  readonly id = "starter:blink";
  readonly label = "Starter Sketches (In-Memory)";
  readonly isLocal = false;
  readonly #files = new Map<string, string>([
    ["/README.md", STARTER_README],
    ["/blink-avr/blink-avr.ino", STARTER_BLINK_AVR],
    ["/blink-esp32/blink-esp32.ino", STARTER_BLINK_ESP32],
  ]);
  readonly #dirs = new Set<string>(["/", "/blink-avr", "/blink-esp32"]);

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
    for (const key of [...this.#files.keys()]) {
      if (key.startsWith(prefix)) this.#files.delete(key);
    }
    for (const dir of [...this.#dirs]) {
      if (dir.startsWith(prefix)) this.#dirs.delete(dir);
    }
  }

  snapshotFiles(): ReadonlyMap<string, string> {
    return new Map(this.#files);
  }
}
