import { MemoryFs } from "unkernel/web";
import {
  STARTER_BLINK_AVR,
  STARTER_BLINK_ESP32,
  STARTER_README,
  STARTER_SEVEN_SEGMENT_COUNTER,
  STARTER_SEVEN_SEGMENT_COUNTER_DIAGRAM,
  STARTER_SERVO_SWEEP,
  STARTER_SERVO_SWEEP_DIAGRAM,
  STARTER_SERVO_LIBRARY_CPP,
  STARTER_SERVO_LIBRARY_H,
  STARTER_SIM_DEMO,
  STARTER_SIM_DEMO_DIAGRAM,
  STARTER_ULTRASONIC_DISTANCE,
  STARTER_ULTRASONIC_DISTANCE_DIAGRAM,
} from "./starter-files.ts";
import { normalizeWorkspacePath, type WorkspaceBackend, type WorkspaceEntry } from "./workspace.ts";

export { STARTER_BLINK_AVR, STARTER_BLINK_ESP32, STARTER_README };

function populateMemoryFs(files: ReadonlyMap<string, string>): MemoryFs {
  const fs = new MemoryFs();
  for (const [rawPath, content] of files.entries()) {
    const normalized = normalizeWorkspacePath(rawPath);
    const parent = normalized.slice(0, normalized.lastIndexOf("/"));
    if (parent) {
      fs.mkdirp(parent);
    }
    fs.writeFile(normalized, content);
  }
  return fs;
}

export class MemoryWorkspaceBackend implements WorkspaceBackend {
  readonly id: string;
  readonly label: string;
  readonly isLocal = false;
  readonly fs: MemoryFs;

  constructor(opts: { id: string; label: string; files?: ReadonlyMap<string, string> }) {
    this.id = opts.id;
    this.label = opts.label;
    this.fs =
      opts.files && opts.files.size > 0
        ? populateMemoryFs(opts.files)
        : new MemoryFs({
            "README.md": STARTER_README,
            "blink-avr": {
              "blink-avr.ino": STARTER_BLINK_AVR,
            },
            "blink-esp32": {
              "blink-esp32.ino": STARTER_BLINK_ESP32,
            },
            "simulator-demo": {
              "simulator-demo.ino": STARTER_SIM_DEMO,
              "diagram.json": STARTER_SIM_DEMO_DIAGRAM,
            },
            "servo-sweep": {
              "servo-sweep.ino": STARTER_SERVO_SWEEP,
              "diagram.json": STARTER_SERVO_SWEEP_DIAGRAM,
            },
            "seven-segment-counter": {
              "seven-segment-counter.ino": STARTER_SEVEN_SEGMENT_COUNTER,
              "diagram.json": STARTER_SEVEN_SEGMENT_COUNTER_DIAGRAM,
            },
            "ultrasonic-distance": {
              "ultrasonic-distance.ino": STARTER_ULTRASONIC_DISTANCE,
              "diagram.json": STARTER_ULTRASONIC_DISTANCE_DIAGRAM,
            },
            libraries: {
              Servo: {
                "Servo.h": STARTER_SERVO_LIBRARY_H,
                "Servo.cpp": STARTER_SERVO_LIBRARY_CPP,
              },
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

export class StarterWorkspaceBackend extends MemoryWorkspaceBackend {
  constructor(initialFiles?: ReadonlyMap<string, string>) {
    super({
      id: "starter:blink",
      label: "Examples",
      files: initialFiles,
    });
  }
}
