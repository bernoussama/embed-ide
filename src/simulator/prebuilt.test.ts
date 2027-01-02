import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { START_OPTIONS } from "../fs/start-options.ts";
import { STARTER_WORKSPACE_ID } from "../fs/starter-files.ts";
import { MemoryWorkspaceBackend } from "../fs/starter-project.ts";
import { AvrRunner, CLOCK_HZ } from "./avr-runner.ts";
import { parseIntelHex } from "./intel-hex.ts";
import { findPrebuiltExample, PREBUILT_FQBN, PREBUILT_SKETCHES } from "./prebuilt.ts";

const hexDir = new URL("./prebuilt/", import.meta.url);

describe("prebuilt example programs", () => {
  it("has one for every AVR example on the start screen, and no others", () => {
    const avrExamples = START_OPTIONS.flatMap((option) =>
      option.kind === "example" && option.id !== "blink-esp32" ? [option.path.split("/")[1]!] : [],
    ).sort();
    expect([...PREBUILT_SKETCHES.keys()].sort()).toEqual(avrExamples);
    expect(readdirSync(hexDir).sort()).toEqual(avrExamples.map((name) => `${name}.hex`).sort());
  });

  it("runs Traffic light", () => {
    const hex = readFileSync(new URL("traffic-light.hex", hexDir), "utf8");
    const runner = new AvrRunner(parseIntelHex(hex));
    let out = "";
    runner.onSerialTx = (byte) => (out += String.fromCharCode(byte));
    runner.runCycles(0.1 * CLOCK_HZ);
    expect(out).toContain("Traffic light ready");
  });
});

describe("findPrebuiltExample", () => {
  const sketchPath = "/traffic-light/traffic-light.ino";
  const source = PREBUILT_SKETCHES.get("traffic-light")!;

  function open(name = "traffic-light") {
    const workspace = new MemoryWorkspaceBackend({ id: STARTER_WORKSPACE_ID, label: "Examples" });
    return {
      workspace,
      paths: [`/${name}/${name}.ino`, `/${name}/diagram.json`],
      tabs: [] as { path: string; content: string }[],
      sketchDir: `/${name}`,
      fqbn: PREBUILT_FQBN,
    };
  }

  it("applies to an unedited example, whatever its diagram says", async () => {
    const query = open();
    await query.workspace.writeFileText("/traffic-light/diagram.json", "{}");
    query.tabs.push({ path: sketchPath, content: source });
    expect(await findPrebuiltExample(query)).toBe("traffic-light");
  });

  it("stops applying on an unsaved edit and on a saved one with the editor closed", async () => {
    const query = open();
    const edited = source.replace("ready", "edited");
    expect(
      await findPrebuiltExample({ ...query, tabs: [{ path: sketchPath, content: edited }] }),
    ).toBeNull();
    await query.workspace.writeFileText(sketchPath, edited);
    expect(await findPrebuiltExample(query)).toBeNull();
  });

  it("stops applying when a file is added, the board changes or the project isn't ours", async () => {
    const query = open();
    const paths = [...query.paths, "/traffic-light/extra.cpp"];
    expect(await findPrebuiltExample({ ...query, paths })).toBeNull();
    expect(await findPrebuiltExample({ ...query, fqbn: "arduino:avr:nano" })).toBeNull();
    const workspace = new MemoryWorkspaceBackend({ id: "imported:x", label: "x" });
    expect(await findPrebuiltExample({ ...query, workspace })).toBeNull();
  });

  it("leaves examples that use libraries to the real build once libraries are installed", async () => {
    const library = "/libraries/Servo-1.3.0/src/Servo.h";
    const servo = open("servo-sweep");
    expect(await findPrebuiltExample(servo)).toBe("servo-sweep");
    expect(await findPrebuiltExample({ ...servo, paths: [...servo.paths, library] })).toBeNull();
    const traffic = open();
    expect(await findPrebuiltExample({ ...traffic, paths: [...traffic.paths, library] })).toBe(
      "traffic-light",
    );
  });
});
