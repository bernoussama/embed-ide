import { parseI2CAddress } from "./i2c.ts";
import {
  NEOPIXEL_DEFAULT_PIXELS,
  PART_SPECS,
  partSpec,
  SEGMENT_PINS,
  type PartKind,
  type PartSpec,
} from "./parts.ts";
import { ANALOG_PIN_BASE, parsePinLabel, pinLabel } from "./pins.ts";

/** Subset of Wokwi's diagram.json: parts with positions and wire connections. */
export interface DiagramPart {
  id: string;
  type: string;
  left: number;
  top: number;
  attrs: Record<string, string>;
  /** Fields we don't use ("rotate", "hide", ...), kept so saving doesn't drop them. */
  extra?: Record<string, unknown>;
}

export interface DiagramConnection {
  /** "partId:pinName" */
  from: string;
  to: string;
  color: string;
  /** Wokwi's wire routing hints (4th array element), kept as-is. */
  route?: unknown[];
}

export interface Diagram {
  parts: DiagramPart[];
  connections: DiagramConnection[];
}

/** How a part reacts to, or drives, Arduino pins. Derived from the diagram by `resolveBindings`. */
export type PartBinding =
  /** LED lit when `pin` is high (or low when `activeLow`). Brightness follows PWM duty. */
  | { kind: "led"; partId: string; pin: number; activeLow: boolean }
  /** Common-cathode RGB LED; each channel's brightness follows its pin's PWM duty. Unwired channels are null. */
  | {
      kind: "rgb-led";
      partId: string;
      channels: [r: number | null, g: number | null, b: number | null];
    }
  /** WS2812B NeoPixel ring; `pixels` is its LED count (diagram attr, default 8). */
  | { kind: "neopixel"; partId: string; pin: number; pixels: number }
  /** Pressing pulls `pin` to `pressedHigh`; releasing returns it to the opposite level. */
  | { kind: "pushbutton"; partId: string; pin: number; pressedHigh: boolean }
  /** Slide switch common pin; `levels[value]` is the level seen with the handle left (0) or right (1). */
  | { kind: "slide-switch"; partId: string; pin: number; levels: [off: boolean, on: boolean] }
  /** Potentiometer wiper or light sensor AO driving analog `pin` (14-19). */
  | { kind: "potentiometer" | "photoresistor"; partId: string; pin: number }
  /** Passive buzzer sounding at the frequency `pin` toggles at. */
  | { kind: "buzzer"; partId: string; pin: number }
  /** Servo horn driven by the PWM pulse width on `pin`. */
  | { kind: "servo"; partId: string; pin: number }
  /** Single-digit 7-segment display; segments are A-G, DP in `SEGMENT_PINS` order (null when unwired). */
  | {
      kind: "seven-segment";
      partId: string;
      segments: [
        number | null,
        number | null,
        number | null,
        number | null,
        number | null,
        number | null,
        number | null,
        number | null,
      ];
      commonAnode: boolean;
    }
  /** HC-SR04 ultrasonic sensor: `trig` starts a measurement, `echo` stays high for its pulse. */
  | { kind: "hc-sr04"; partId: string; trig: number; echo: number }
  /** HD44780 16x2 LCD behind a PCF8574 I2C backpack. */
  | { kind: "lcd1602"; partId: string; address: number }
  /** SSD1306 128x64 I2C OLED. */
  | { kind: "ssd1306"; partId: string; address: number };

const BOARD_SIZE = { width: 274, height: 202 };

export const DEFAULT_DIAGRAM: Diagram = {
  parts: [
    { id: "uno", type: "wokwi-arduino-uno", left: 0, top: 0, attrs: {} },
    { id: "led1", type: "wokwi-led", left: 100, top: -110, attrs: { color: "red", label: "D13" } },
    {
      id: "btn1",
      type: "wokwi-pushbutton",
      left: 190,
      top: -80,
      attrs: { color: "green", label: "D2" },
    },
    { id: "pot1", type: "wokwi-potentiometer", left: 190, top: 230, attrs: { value: "512" } },
  ],
  connections: [
    ["led1:A", "uno:13", "green"],
    ["led1:C", "uno:GND.1", "black"],
    ["btn1:1.l", "uno:2", "orange"],
    ["btn1:2.l", "uno:GND.1", "black"],
    ["pot1:SIG", "uno:A0", "blue"],
    ["pot1:VCC", "uno:5V", "red"],
    ["pot1:GND", "uno:GND.2", "black"],
  ].map(([from, to, color]) => ({ from: from!, to: to!, color: color! })),
};

/** True for the Arduino board part (the one whose pins map to the chip). */
export function isBoardType(type: string): boolean {
  return type === "wokwi-arduino-uno" || type === "wokwi-arduino-nano";
}

const PART_KEYS = new Set(["id", "type", "left", "top", "attrs"]);

/** Parses Wokwi diagram.json text. Unknown fields are kept for saving; throws on invalid structure. */
export function parseDiagram(text: string): Diagram {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== "object" || raw === null) throw new Error("diagram.json must be an object");
  const { parts, connections } = raw as { parts?: unknown; connections?: unknown };
  if (!Array.isArray(parts)) throw new Error('diagram.json: missing "parts" array');

  const outParts = parts.map((p, i): DiagramPart => {
    const part = p as Record<string, unknown> | null;
    if (!part || typeof part.id !== "string" || typeof part.type !== "string") {
      throw new Error(`diagram.json: parts[${i}] needs "id" and "type"`);
    }
    const attrs: Record<string, string> = {};
    if (part.attrs && typeof part.attrs === "object") {
      for (const [key, value] of Object.entries(part.attrs)) attrs[key] = String(value);
    }
    const extra = Object.fromEntries(Object.entries(part).filter(([key]) => !PART_KEYS.has(key)));
    return {
      id: part.id,
      type: part.type,
      left: typeof part.left === "number" ? part.left : 0,
      top: typeof part.top === "number" ? part.top : 0,
      attrs,
      ...(Object.keys(extra).length > 0 && { extra }),
    };
  });

  const outConnections = (Array.isArray(connections) ? connections : []).flatMap(
    (c): DiagramConnection[] => {
      if (!Array.isArray(c) || typeof c[0] !== "string" || typeof c[1] !== "string") return [];
      const route = Array.isArray(c[3]) ? (c[3] as unknown[]) : undefined;
      return [
        {
          from: c[0],
          to: c[1],
          color: typeof c[2] === "string" ? c[2] : "green",
          ...(route && { route }),
        },
      ];
    },
  );
  return { parts: outParts, connections: outConnections };
}

/** Serializes to Wokwi's diagram.json format (round-trips with parseDiagram). */
export function serializeDiagram(diagram: Diagram): string {
  const json = {
    version: 1,
    author: "embed-ide",
    editor: "wokwi",
    parts: diagram.parts.map(({ id, type, left, top, attrs, extra }) => ({
      type,
      id,
      top,
      left,
      attrs,
      ...extra,
    })),
    connections: diagram.connections.map(({ from, to, color, route }) => [
      from,
      to,
      color,
      route ?? [],
    ]),
  };
  // One part / connection per line keeps diffs readable.
  const lines = (items: unknown[]) =>
    items.map((item) => `    ${JSON.stringify(item)}`).join(",\n");
  return [
    "{",
    `  "version": ${json.version},`,
    `  "author": ${JSON.stringify(json.author)},`,
    `  "editor": ${JSON.stringify(json.editor)},`,
    `  "parts": [\n${lines(json.parts)}\n  ],`,
    `  "connections": [\n${lines(json.connections)}\n  ]`,
    "}",
    "",
  ].join("\n");
}

/** Path of the diagram.json for a sketch directory ("/" or "/blink"). */
export function diagramPathFor(sketchDir: string): string {
  return sketchDir === "/" ? "/diagram.json" : `${sketchDir.replace(/\/$/, "")}/diagram.json`;
}

/**
 * Picks the diagram.json for a sketch: the one next to it, else one at the workspace root.
 * Paths are workspace paths ("/blink/blink.ino").
 */
export function findDiagramPath(paths: readonly string[], sketchDir: string): string | null {
  const own = diagramPathFor(sketchDir);
  if (paths.includes(own)) return own;
  return paths.includes("/diagram.json") ? "/diagram.json" : null;
}

/** LED count from a part's `pixels` attr, falling back to 8 when absent or invalid. */
export function neopixelPixels(part: DiagramPart): number {
  const count = Number.parseInt(part.attrs.pixels ?? "", 10);
  return count > 0 ? count : NEOPIXEL_DEFAULT_PIXELS;
}

const GND = "<gnd>";
const VCC = "<5v>";
type Net = number | typeof GND | typeof VCC | null;

/** Builds a lookup from "part pin" to the Arduino pin (or GND/5V rail) it is wired to, following connections as nets. */
function netResolver(diagram: Diagram): ((partId: string, pin: string) => Net) | null {
  const board = diagram.parts.find((p) => isBoardType(p.type));
  if (!board) return null;

  // Union-find over "part:pin" endpoints. Board power pins are merged into shared GND/5V nets.
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    const p = parent.get(key);
    if (p === undefined || p === key) return key;
    const root = find(p);
    parent.set(key, root);
    return root;
  };
  const union = (a: string, b: string) => {
    parent.set(find(a), find(b));
    parent.set(a, parent.get(a) ?? a);
    parent.set(b, parent.get(b) ?? b);
  };
  const canonical = (endpoint: string): string => {
    const sep = endpoint.indexOf(":");
    if (sep < 0) return endpoint;
    const part = endpoint.slice(0, sep);
    const pin = endpoint.slice(sep + 1);
    if (part !== board.id) return endpoint;
    if (pin.startsWith("GND")) return GND;
    if (pin === "5V") return VCC;
    return endpoint;
  };
  for (const { from, to } of diagram.connections) union(canonical(from), canonical(to));

  return (partId, pin) => {
    const root = find(`${partId}:${pin}`);
    if (root === find(GND)) return GND;
    if (root === find(VCC)) return VCC;
    for (const key of parent.keys()) {
      if (!key.startsWith(`${board.id}:`) || find(key) !== root) continue;
      const pinNumber = parsePinLabel(key.slice(board.id.length + 1));
      if (pinNumber !== null) return pinNumber;
    }
    return null;
  };
}

/** Arduino pin each of a part's signal pins is wired to (null when unwired), in catalog order. */
export function partSignalPins(diagram: Diagram, part: DiagramPart): Array<number | null> {
  const spec = partSpec(part.type);
  const netOf = netResolver(diagram);
  if (!spec || !netOf) return [];
  return spec.signals.map((s) => {
    const net = netOf(part.id, s.pin);
    return typeof net === "number" ? net : null;
  });
}

/** Resolves which Arduino pins each supported part is wired to. Parts with no wired signal are skipped. */
export function resolveBindings(diagram: Diagram): PartBinding[] {
  const netOf = netResolver(diagram);
  if (!netOf) return [];
  const pinOf = (partId: string, pin: string): number | null => {
    const net = netOf(partId, pin);
    return typeof net === "number" ? net : null;
  };

  const bindings: PartBinding[] = [];
  for (const part of diagram.parts) {
    const kind = partSpec(part.type)?.kind;
    const partId = part.id;
    switch (kind) {
      case "led": {
        const anode = netOf(partId, "A");
        const cathode = netOf(partId, "C");
        if (typeof anode === "number")
          bindings.push({ kind, partId, pin: anode, activeLow: false });
        else if (typeof cathode === "number" && anode === VCC)
          bindings.push({ kind, partId, pin: cathode, activeLow: true });
        break;
      }
      case "rgb-led": {
        const channels: [number | null, number | null, number | null] = [
          pinOf(partId, "R"),
          pinOf(partId, "G"),
          pinOf(partId, "B"),
        ];
        if (channels.some((c) => c !== null)) bindings.push({ kind, partId, channels });
        break;
      }
      case "neopixel": {
        const pin = pinOf(partId, "DIN");
        if (pin !== null) bindings.push({ kind, partId, pin, pixels: neopixelPixels(part) });
        break;
      }
      case "pushbutton": {
        // Each side of the button has two pin names that are internally shorted.
        const sides = [
          ["1.l", "1.r"],
          ["2.l", "2.r"],
        ].map((names) => names.map((n) => netOf(partId, n!)));
        for (const [mine, other] of [
          [sides[0], sides[1]],
          [sides[1], sides[0]],
        ] as const) {
          const pin = mine?.find((n): n is number => typeof n === "number");
          const rail = other?.find((n) => n === GND || n === VCC);
          if (pin !== undefined && rail !== undefined) {
            bindings.push({ kind, partId, pin, pressedHigh: rail === VCC });
            break;
          }
        }
        break;
      }
      case "slide-switch": {
        // Handle left joins pins 1-2, right joins 2-3. An open side reads high (INPUT_PULLUP).
        const pin = pinOf(partId, "2");
        if (pin !== null)
          bindings.push({
            kind,
            partId,
            pin,
            levels: [netOf(partId, "1") !== GND, netOf(partId, "3") !== GND],
          });
        break;
      }
      case "potentiometer":
      case "photoresistor": {
        const pin = pinOf(partId, kind === "potentiometer" ? "SIG" : "AO");
        if (pin !== null && pin >= ANALOG_PIN_BASE) bindings.push({ kind, partId, pin });
        break;
      }
      case "buzzer": {
        const pin = pinOf(partId, "2");
        if (pin !== null) bindings.push({ kind, partId, pin });
        break;
      }
      case "servo": {
        const pin = pinOf(partId, "PWM");
        if (pin !== null) bindings.push({ kind, partId, pin });
        break;
      }
      case "seven-segment": {
        const segments = SEGMENT_PINS.map((pin) => pinOf(partId, pin)) as [
          number | null,
          number | null,
          number | null,
          number | null,
          number | null,
          number | null,
          number | null,
          number | null,
        ];
        if (segments.some((pin) => pin !== null)) {
          const attr = part.attrs.commonAnode;
          const commonAnode = attr !== undefined && attr !== "false" && attr !== "0";
          bindings.push({ kind, partId, segments, commonAnode });
        }
        break;
      }
      case "hc-sr04": {
        const trig = pinOf(partId, "TRIG");
        const echo = pinOf(partId, "ECHO");
        if (trig !== null && echo !== null) bindings.push({ kind, partId, trig, echo });
        break;
      }
      case "lcd1602": {
        if (part.attrs.pins?.toLowerCase() === "i2c")
          bindings.push({
            kind,
            partId,
            address: parseI2CAddress(part.attrs.address, 0x27),
          });
        break;
      }
      case "ssd1306": {
        bindings.push({
          kind,
          partId,
          address: parseI2CAddress(part.attrs.address, 0x3c),
        });
        break;
      }
      case undefined:
        break;
    }
  }
  return bindings;
}

/** Board pin name for a rail, preferring the header on the part's side of the board. */
function railPin(rail: "gnd" | "vcc", side: PartSpec["side"]): string {
  if (rail === "vcc") return "5V";
  return side === "top" ? "GND.1" : "GND.2";
}

/** Uno header x positions (diagram px from the board's left edge), used to place parts near their pin. */
function boardPinX(label: string): number {
  if (/^\d+$/.test(label)) {
    const pin = Number(label);
    return pin >= 8 ? 125 + (13 - pin) * 9.6 : 189 + (7 - pin) * 9.5;
  }
  const analog = /^A(\d)$/.exec(label);
  return analog ? 208 + Number(analog[1]) * 9.5 : 160;
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function partRect(part: DiagramPart): Rect {
  const [width, height] = isBoardType(part.type)
    ? [BOARD_SIZE.width, BOARD_SIZE.height]
    : (partSpec(part.type)?.size ?? [80, 80]);
  return { left: part.left, top: part.top, width, height };
}

const PLACE_GAP = 14;
const ROW_STEP = 100;
const PIN_CLEARANCE = 45;

/** Finds a free spot for a new part above or below the board, as close as possible to `targetX`. */
function placePart(
  diagram: Diagram,
  board: DiagramPart,
  spec: PartSpec,
  targetX: number,
): { left: number; top: number } {
  const [width, height] = spec.size;
  const taken = diagram.parts.map(partRect);
  const free = (r: Rect) =>
    taken.every(
      (t) =>
        r.left + r.width + PLACE_GAP <= t.left ||
        t.left + t.width + PLACE_GAP <= r.left ||
        r.top + r.height + PLACE_GAP <= t.top ||
        t.top + t.height + PLACE_GAP <= r.top,
    );
  const xs = Array.from({ length: 101 }, (_, i) => board.left - 250 + i * 8).sort(
    (a, b) => Math.abs(a + width / 2 - targetX) - Math.abs(b + width / 2 - targetX),
  );
  for (let row = 0; row < 8; row++) {
    const top =
      spec.side === "top"
        ? board.top - PIN_CLEARANCE - height - row * ROW_STEP
        : board.top + BOARD_SIZE.height + PIN_CLEARANCE + row * ROW_STEP;
    for (const left of xs) {
      if (free({ left, top, width, height })) return { left, top };
    }
  }
  return { left: board.left + BOARD_SIZE.width + 400, top: board.top };
}

/**
 * Adds a catalog part wired to the given Arduino pins (one per signal pin, in catalog order),
 * plus its GND / 5V wires, placed in a free spot near its first pin. Returns the new diagram and part id.
 */
export function addPart(
  diagram: Diagram,
  kind: PartKind,
  pins: readonly number[],
): { diagram: Diagram; partId: string } {
  const spec = PART_SPECS.find((s) => s.kind === kind)!;
  const board = diagram.parts.find((p) => isBoardType(p.type));
  if (!board) throw new Error("The diagram has no Arduino board to wire to.");
  if (pins.length !== spec.signals.length)
    throw new Error(`${spec.label} needs ${spec.signals.length} pin(s).`);

  const ids = new Set(diagram.parts.map((p) => p.id));
  let n = 1;
  while (ids.has(`${spec.idPrefix}${n}`)) n++;
  const partId = `${spec.idPrefix}${n}`;

  const targetX =
    pins.length > 0
      ? board.left + boardPinX(pinLabel(pins[0]!))
      : board.left + BOARD_SIZE.width / 2;
  const pos = placePart(diagram, board, spec, targetX);
  const part: DiagramPart = { id: partId, type: spec.type, ...pos, attrs: { ...spec.attrs } };
  const wires: DiagramConnection[] = [
    ...spec.signals.map((s, i) => ({
      from: `${partId}:${s.pin}`,
      to: `${board.id}:${pinLabel(pins[i]!)}`,
      color: s.color,
    })),
    ...(spec.fixed ?? []).map((wire) => ({
      from: `${partId}:${wire.pin}`,
      to: `${board.id}:${wire.boardPin}`,
      color: wire.color,
    })),
    ...spec.gnd.map((pin) => ({
      from: `${partId}:${pin}`,
      to: `${board.id}:${railPin("gnd", spec.side)}`,
      color: "black",
    })),
    ...spec.vcc.map((pin) => ({
      from: `${partId}:${pin}`,
      to: `${board.id}:${railPin("vcc", spec.side)}`,
      color: "red",
    })),
  ];
  return {
    diagram: { parts: [...diagram.parts, part], connections: [...diagram.connections, ...wires] },
    partId,
  };
}

/** Moves a part; every other field (attrs, extra, wires) is kept. */
export function movePart(diagram: Diagram, partId: string, left: number, top: number): Diagram {
  return {
    ...diagram,
    parts: diagram.parts.map((p) => (p.id === partId ? { ...p, left, top } : p)),
  };
}

/** Removes a part and every wire attached to it. */
export function removePart(diagram: Diagram, partId: string): Diagram {
  const attached = (endpoint: string) => endpoint.startsWith(`${partId}:`);
  return {
    parts: diagram.parts.filter((p) => p.id !== partId),
    connections: diagram.connections.filter((c) => !attached(c.from) && !attached(c.to)),
  };
}

/** Rewires one of a part's signal pins to a different Arduino pin, keeping the wire color. */
export function setPartPin(
  diagram: Diagram,
  partId: string,
  signalPin: string,
  pin: number,
): Diagram {
  const board = diagram.parts.find((p) => isBoardType(p.type));
  const part = diagram.parts.find((p) => p.id === partId);
  if (!board || !part) return diagram;
  const endpoint = `${partId}:${signalPin}`;
  const toBoardIo = (c: DiagramConnection) => {
    const other = c.from === endpoint ? c.to : c.to === endpoint ? c.from : null;
    return (
      other !== null &&
      other.startsWith(`${board.id}:`) &&
      parsePinLabel(other.slice(board.id.length + 1)) !== null
    );
  };
  const old = diagram.connections.findIndex(toBoardIo);
  const color =
    diagram.connections[old]?.color ??
    partSpec(part.type)?.signals.find((s) => s.pin === signalPin)?.color ??
    "green";
  const wire = { from: endpoint, to: `${board.id}:${pinLabel(pin)}`, color };
  // Replace the old wire in place (keeps diagram.json diffs small) and drop any duplicates.
  const connections = diagram.connections.flatMap((c, i) =>
    i === old ? [wire] : toBoardIo(c) ? [] : [c],
  );
  return { parts: diagram.parts, connections: old < 0 ? [...connections, wire] : connections };
}
