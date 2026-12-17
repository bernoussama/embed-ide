import { describe, expect, it } from "vite-plus/test";
import {
  addPart,
  DEFAULT_DIAGRAM,
  findDiagramPath,
  movePart,
  parseDiagram,
  partSignalPins,
  removePart,
  resolveBindings,
  serializeDiagram,
  setPartPin,
} from "./diagram.ts";
import {
  STARTER_SEVEN_SEGMENT_COUNTER_DIAGRAM,
  STARTER_SERVO_SWEEP_DIAGRAM,
  STARTER_SIM_DEMO_DIAGRAM,
  STARTER_ULTRASONIC_DISTANCE_DIAGRAM,
} from "../fs/starter-files.ts";
import { parsePinLabel } from "./pins.ts";

describe("resolveBindings", () => {
  it("wires the default diagram: LED on D13, button on D2 to GND, pot on A0", () => {
    expect(resolveBindings(DEFAULT_DIAGRAM)).toEqual([
      { kind: "led", partId: "led1", pin: 13, activeLow: false },
      { kind: "pushbutton", partId: "btn1", pin: 2, pressedHigh: false },
      { kind: "potentiometer", partId: "pot1", pin: 14 },
    ]);
  });

  it("parses a Wokwi diagram.json, including a button to 5V and an active-low LED", () => {
    const diagram = parseDiagram(
      JSON.stringify({
        version: 1,
        editor: "wokwi",
        parts: [
          { type: "wokwi-arduino-nano", id: "nano", top: 0, left: 0, attrs: {} },
          { type: "wokwi-led", id: "led2", top: -50, left: 40, attrs: { color: "blue" } },
          { type: "wokwi-pushbutton", id: "b", top: -50, left: 120, attrs: {} },
          { type: "wokwi-potentiometer", id: "p", top: 80, left: 0, attrs: {} },
        ],
        connections: [
          ["led2:A", "nano:5V", "red", []],
          ["led2:C", "nano:7", "black", []],
          ["b:2.r", "nano:5V", "red", []],
          ["b:1.r", "nano:A3", "green", []],
          ["p:SIG", "nano:A5.2", "blue", []],
        ],
      }),
    );
    expect(resolveBindings(diagram)).toEqual([
      { kind: "led", partId: "led2", pin: 7, activeLow: true },
      { kind: "pushbutton", partId: "b", pin: 17, pressedHigh: true },
      { kind: "potentiometer", partId: "p", pin: 19 },
    ]);
  });

  it("follows pins through a shared net and ignores unconnected parts", () => {
    const diagram = parseDiagram(
      JSON.stringify({
        parts: [
          { type: "wokwi-arduino-uno", id: "uno" },
          { type: "wokwi-led", id: "a" },
          { type: "wokwi-led", id: "b" },
          { type: "wokwi-led", id: "floating" },
        ],
        connections: [
          ["uno:9", "a:A", "green"],
          ["a:A", "b:A", "green"],
        ],
      }),
    );
    expect(resolveBindings(diagram)).toEqual([
      { kind: "led", partId: "a", pin: 9, activeLow: false },
      { kind: "led", partId: "b", pin: 9, activeLow: false },
    ]);
  });

  it("resolves a NeoPixel ring with its pixels attr (default 8)", () => {
    const diagram = parseDiagram(
      JSON.stringify({
        parts: [
          { type: "wokwi-arduino-uno", id: "uno" },
          { type: "wokwi-led-ring", id: "ring", attrs: { pixels: "16" } },
          { type: "wokwi-led-ring", id: "ring2", attrs: {} },
          { type: "wokwi-led-ring", id: "floating" },
        ],
        connections: [
          ["ring:DIN", "uno:6", "green"],
          ["ring2:DIN", "uno:7", "green"],
        ],
      }),
    );
    expect(resolveBindings(diagram)).toEqual([
      { kind: "neopixel", partId: "ring", pin: 6, pixels: 16 },
      { kind: "neopixel", partId: "ring2", pin: 7, pixels: 8 },
    ]);
  });

  it("rejects invalid diagrams and picks the diagram.json next to the sketch, else the root one", () => {
    expect(() => parseDiagram("{}")).toThrow(/parts/);
    expect(findDiagramPath(["/a/diagram.json", "/diagram.json", "/a/a.ino"], "/a")).toBe(
      "/a/diagram.json",
    );
    expect(findDiagramPath(["/a/diagram.json", "/diagram.json"], "/b")).toBe("/diagram.json");
    expect(findDiagramPath(["/a/diagram.json"], "/b")).toBeNull();
    expect(parsePinLabel("GND.1")).toBeNull();
    expect(parsePinLabel("A0")).toBe(14);
  });
});

describe("editing parts", () => {
  it("adds a part wired to the chosen pins plus its GND/5V rails, in a free spot", () => {
    const { diagram, partId } = addPart(DEFAULT_DIAGRAM, "rgb-led", [9, 10, 11]);
    expect(partId).toBe("rgb1");
    expect(
      diagram.connections.filter((c) => c.from.startsWith("rgb1:")).map((c) => [c.from, c.to]),
    ).toEqual([
      ["rgb1:R", "uno:9"],
      ["rgb1:G", "uno:10"],
      ["rgb1:B", "uno:11"],
      ["rgb1:COM", "uno:GND.1"],
    ]);
    expect(resolveBindings(diagram)).toContainEqual({
      kind: "rgb-led",
      partId: "rgb1",
      channels: [9, 10, 11],
    });

    const added = diagram.parts.find((p) => p.id === "rgb1")!;
    const overlaps = DEFAULT_DIAGRAM.parts.some(
      (p) => Math.abs(p.left - added.left) < 40 && Math.abs(p.top - added.top) < 40,
    );
    expect(overlaps).toBe(false);
    // Digital parts go above the board, near the header.
    expect(added.top + 73).toBeLessThan(0);
  });

  it("removes a part with all its wires, and rewires a pin in place", () => {
    const withPot = addPart(DEFAULT_DIAGRAM, "photoresistor", [15]).diagram;
    expect(
      partSignalPins(
        withPot,
        withPot.parts.find((p) => p.id === "ldr1")!,
      ),
    ).toEqual([15]);

    const removed = removePart(withPot, "btn1");
    expect(removed.parts.map((p) => p.id)).toEqual(["uno", "led1", "pot1", "ldr1"]);
    expect(
      removed.connections.some((c) => c.from.startsWith("btn1:") || c.to.startsWith("btn1:")),
    ).toBe(false);

    const rewired = setPartPin(removed, "led1", "A", 5);
    expect(rewired.connections[0]).toEqual({ from: "led1:A", to: "uno:5", color: "green" });
    expect(resolveBindings(rewired)[0]).toEqual({
      kind: "led",
      partId: "led1",
      pin: 5,
      activeLow: false,
    });
  });

  it("round-trips through diagram.json and keeps fields it doesn't use", () => {
    const text = JSON.stringify({
      parts: [{ type: "wokwi-led", id: "l", top: 1, left: 2, rotate: 90, attrs: { color: "red" } }],
      connections: [["l:A", "uno:13", "green", ["v10", "h5"]]],
    });
    const diagram = parseDiagram(text);
    expect(parseDiagram(serializeDiagram(diagram))).toEqual(diagram);
    expect(serializeDiagram(diagram)).toContain('"rotate":90');
    expect(serializeDiagram(diagram)).toContain('["l:A","uno:13","green",["v10","h5"]]');
  });
});

it("the starter simulator demo wires its parts to the pins its sketch uses", () => {
  const bindings = resolveBindings(parseDiagram(STARTER_SIM_DEMO_DIAGRAM));
  expect(bindings).toEqual(
    expect.arrayContaining([
      { kind: "rgb-led", partId: "rgb1", channels: [10, 9, 6] },
      { kind: "slide-switch", partId: "sw1", pin: 4, levels: [false, true] },
      { kind: "photoresistor", partId: "ldr1", pin: 14 },
      { kind: "potentiometer", partId: "pot1", pin: 15 },
      { kind: "buzzer", partId: "bz1", pin: 12 },
      { kind: "neopixel", partId: "ring1", pin: 7, pixels: 8 },
    ]),
  );
});

describe("servo, 7-segment and HC-SR04 bindings", () => {
  it("resolves the servo PWM pin and the HC-SR04 trigger/echo pins", () => {
    expect(resolveBindings(parseDiagram(STARTER_SERVO_SWEEP_DIAGRAM))).toEqual([
      { kind: "servo", partId: "servo1", pin: 9 },
    ]);
    expect(resolveBindings(parseDiagram(STARTER_ULTRASONIC_DISTANCE_DIAGRAM))).toEqual([
      { kind: "hc-sr04", partId: "us1", trig: 9, echo: 10 },
    ]);
  });

  it("resolves 7-segment segment pins and the common-anode attribute", () => {
    const bindings = resolveBindings(parseDiagram(STARTER_SEVEN_SEGMENT_COUNTER_DIAGRAM));
    expect(bindings).toEqual([
      {
        kind: "seven-segment",
        partId: "seg1",
        segments: [2, 3, 4, 5, 6, 7, 8, 9],
        commonAnode: false,
      },
    ]);

    const diagram = parseDiagram(
      JSON.stringify({
        parts: [
          { type: "wokwi-arduino-uno", id: "uno" },
          { type: "wokwi-7segment", id: "seg2", attrs: { commonAnode: "true" } },
        ],
        connections: [
          ["seg2:A", "uno:2", "red"],
          ["seg2:COM.1", "uno:5V", "red"],
        ],
      }),
    );
    expect(resolveBindings(diagram)).toEqual([
      {
        kind: "seven-segment",
        partId: "seg2",
        segments: [2, null, null, null, null, null, null, null],
        commonAnode: true,
      },
    ]);
  });
});

it("binds I2C displays with their diagram addresses and wires added displays to A4/A5", () => {
  const diagram = parseDiagram(
    JSON.stringify({
      parts: [
        { type: "wokwi-arduino-uno", id: "uno" },
        { type: "wokwi-lcd1602", id: "lcd1", attrs: { pins: "i2c" } },
        { type: "wokwi-lcd1602", id: "parallel", attrs: { pins: "full" } },
        { type: "wokwi-ssd1306", id: "oled1", attrs: { address: "0x3d" } },
      ],
      connections: [],
    }),
  );
  expect(resolveBindings(diagram)).toEqual([
    { kind: "lcd1602", partId: "lcd1", address: 0x27 },
    { kind: "ssd1306", partId: "oled1", address: 0x3d },
  ]);

  const added = addPart(DEFAULT_DIAGRAM, "ssd1306", []);
  expect(added.partId).toBe("oled1");
  expect(
    added.diagram.connections.filter((c) => c.from.startsWith("oled1:")).map((c) => [c.from, c.to]),
  ).toEqual([
    ["oled1:DATA", "uno:A4"],
    ["oled1:CLK", "uno:A5"],
    ["oled1:GND", "uno:GND.1"],
    ["oled1:VIN", "uno:5V"],
  ]);
  expect(resolveBindings(added.diagram)).toContainEqual({
    kind: "ssd1306",
    partId: "oled1",
    address: 0x3c,
  });
});

describe("movePart", () => {
  it("moves one part and keeps unknown fields and wires through a save round trip", () => {
    const diagram = parseDiagram(
      JSON.stringify({
        parts: [
          { type: "wokwi-arduino-uno", id: "uno", top: 0, left: 0, attrs: {}, rotate: 90 },
          { type: "wokwi-led", id: "led1", top: 5, left: 6, attrs: { color: "red" }, hide: false },
        ],
        connections: [["led1:A", "uno:13", "green", ["v0"]]],
      }),
    );
    const moved = movePart(diagram, "uno", 40.5, -12);
    expect(moved.parts.map((p) => [p.id, p.left, p.top])).toEqual([
      ["uno", 40.5, -12],
      ["led1", 6, 5],
    ]);
    expect(moved.connections).toEqual(diagram.connections);
    const saved = JSON.parse(serializeDiagram(moved));
    expect(saved.parts[0]).toMatchObject({ id: "uno", left: 40.5, top: -12, rotate: 90 });
    expect(saved.parts[1]).toMatchObject({ hide: false, attrs: { color: "red" } });
  });
});
