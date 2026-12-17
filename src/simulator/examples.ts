import { STARTER_SIM_DEMO_DIAGRAM } from "../fs/starter-files.ts";
import { DEFAULT_DIAGRAM, parseDiagram, type Diagram } from "./diagram.ts";
import blinkHex from "./fixtures/blink.hex?raw";
import demoHex from "./fixtures/demo.hex?raw";
import serialHex from "./fixtures/serial.hex?raw";

export interface SimulatorExample {
  id: string;
  label: string;
  programName: string;
  hex: string;
  diagram: Diagram;
}

/** Prebuilt AVR programs that run in the simulator without the build VM. */
export const SIMULATOR_EXAMPLES: readonly SimulatorExample[] = [
  {
    id: "blink",
    label: "Blink",
    programName: "blink.hex",
    hex: blinkHex,
    diagram: DEFAULT_DIAGRAM,
  },
  {
    id: "serial",
    label: "Serial",
    programName: "serial.hex",
    hex: serialHex,
    diagram: DEFAULT_DIAGRAM,
  },
  {
    id: "demo",
    label: "All parts",
    programName: "simulator-demo.hex",
    hex: demoHex,
    diagram: parseDiagram(STARTER_SIM_DEMO_DIAGRAM),
  },
];
