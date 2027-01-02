import { STARTER_SIM_DEMO_DIAGRAM } from "../fs/starter-files.ts";
import { DEFAULT_DIAGRAM, parseDiagram, type Diagram } from "./diagram.ts";
import blinkHex from "./fixtures/blink.hex?raw";
import blinkSource from "./fixtures/blink.ino?raw";
import demoHex from "./fixtures/demo.hex?raw";
import demoSource from "./fixtures/demo.ino?raw";
import serialHex from "./fixtures/serial.hex?raw";
import serialSource from "./fixtures/serial.ino?raw";

export interface SimulatorExample {
  id: string;
  label: string;
  programName: string;
  sourceFileName: string;
  description: string;
  hex: string;
  source: string;
  diagram: Diagram;
}

/** Prebuilt AVR programs that run in the simulator without the build VM. */
export const SIMULATOR_EXAMPLES: readonly SimulatorExample[] = [
  {
    id: "blink",
    label: "Blink",
    programName: "blink.hex",
    sourceFileName: "blink.ino",
    description: "Blinks the Uno built-in LED (pin 13) every 500 ms.",
    hex: blinkHex,
    source: blinkSource,
    diagram: DEFAULT_DIAGRAM,
  },
  {
    id: "serial",
    label: "Serial",
    programName: "serial.hex",
    sourceFileName: "serial.ino",
    description: "Prints a tick every second with A0 and echoes bytes sent from Serial Monitor.",
    hex: serialHex,
    source: serialSource,
    diagram: DEFAULT_DIAGRAM,
  },
  {
    id: "demo",
    label: "All parts",
    programName: "simulator-demo.hex",
    sourceFileName: "demo.ino",
    description:
      "Exercises the button, switch, potentiometer, RGB LED, buzzer, light sensor and Serial Monitor.",
    hex: demoHex,
    source: demoSource,
    diagram: parseDiagram(STARTER_SIM_DEMO_DIAGRAM),
  },
];
