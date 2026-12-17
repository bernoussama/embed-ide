import "@xyflow/react/dist/style.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  Handle,
  Panel,
  Position,
  ReactFlow,
  useNodesState,
  type Edge,
  type EdgeProps,
  type EdgeTypes,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import {
  isBoardType,
  movePart,
  removePart,
  type Diagram,
  type PartBinding,
} from "../simulator/diagram.ts";
import type { DisplayState } from "../simulator/display-state.ts";
import {
  partSpec,
  servoAngle,
  sevenSegmentMask,
  sevenSegmentValues,
  type PartKind,
} from "../simulator/parts.ts";
import { PinLevel } from "../simulator/pins.ts";
import {
  routeWires,
  wirePath,
  type Point,
  type WireRect,
  type WireRequest,
  type WireSide,
} from "../simulator/wire-routing.ts";

/** Subset of the wokwi-elements API this view touches. */
type WokwiElement = HTMLElement & {
  pinInfo?: ReadonlyArray<{ name: string; x: number; y: number }>;
  updateComplete?: Promise<unknown>;
  value?: boolean | number;
  min?: number;
  max?: number;
  brightness?: number;
  ledRed?: number;
  ledGreen?: number;
  ledBlue?: number;
  hasSignal?: boolean;
  led13?: boolean;
  ledPower?: boolean;
  angle?: number;
  values?: number[];
  // wokwi-lcd1602
  characters?: Uint8Array | number[];
  cursor?: boolean;
  blink?: boolean;
  cursorX?: number;
  cursorY?: number;
  backlight?: boolean;
  // wokwi-ssd1306
  imageData?: ImageData;
  redraw?: () => void;
  setPixel?: (pixel: number, color: { r: number; g: number; b: number }) => void;
};

const OLED_PIXEL = [232, 244, 255] as const;

/** Draws an SSD1306 GDDRAM snapshot into the element's 128x64 canvas. */
function applyOled(el: WokwiElement, state: Extract<DisplayState, { kind: "ssd1306" }>): void {
  const image = el.imageData;
  if (!image) return;
  const pixels = image.data;
  for (let page = 0; page < 8; page++) {
    for (let col = 0; col < 128; col++) {
      const byte = state.ram[page * 128 + col] ?? 0;
      for (let bit = 0; bit < 8; bit++) {
        const y = page * 8 + bit;
        const index = (y * 128 + col) * 4;
        let lit = false;
        if (state.displayOn) lit = state.entireOn || ((byte >> bit) & 1) !== 0;
        if (state.invert && state.displayOn) lit = !lit;
        pixels[index] = OLED_PIXEL[0];
        pixels[index + 1] = OLED_PIXEL[1];
        pixels[index + 2] = OLED_PIXEL[2];
        pixels[index + 3] = lit ? 255 : 0;
      }
    }
  }
  el.redraw?.();
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PinHandle {
  id: string;
  x: number;
  y: number;
  /** Side of the part the wire leaves through. */
  position: Position;
}

/** Rendered size, pins and press-control area of one part, measured at native scale. */
interface PlacedPart {
  width: number;
  height: number;
  pins: Map<string, PinHandle>;
  /** Area (relative to the part) where a press holds the button / turns the knob. */
  control: Rect | null;
}

interface Layout {
  parts: Map<string, PlacedPart>;
  unsupported: string[];
}

interface PartData extends Record<string, unknown> {
  el: WokwiElement;
  handles: PinHandle[];
  control: Rect | null;
}

type PartNode = Node<PartData, "part">;

/** Pointer travel (screen px) after which a press on a part becomes a move. */
const DRAG_THRESHOLD = 4;
const FIT_OPTIONS = { padding: 24, maxZoom: 1.6 };

/** Parts whose control acts on press instead of moving the part, and where it is inside the element. */
const CONTROL_SELECTOR: Partial<Record<PartKind, string>> = {
  potentiometer: "#knob",
  pushbutton: ".clickable-element",
};

/** Wire colors come from the diagram as CSS color names; anything else falls back to a neutral stroke. */
function wireColor(color: string): string {
  return /^[a-z]+$/i.test(color) ? color : "var(--color-fg-muted)";
}

/** The side of the part nearest to a pin, which is where its wire leaves. */
function exitSide(pin: { x: number; y: number }, width: number, height: number): Position {
  const close = 4;
  // Pins in the lower half (LED legs and similar) leave downward unless they sit on a side edge.
  if (pin.y >= height * 0.5 && pin.x > close && width - pin.x > close) return Position.Bottom;
  const sides: Array<[distance: number, side: Position]> = [
    [pin.y, Position.Top],
    [height - pin.y, Position.Bottom],
    [pin.x, Position.Left],
    [width - pin.x, Position.Right],
  ];
  return sides.reduce((best, s) => (s[0] < best[0] ? s : best))[1];
}

function wireSide(side: Position): WireSide {
  switch (side) {
    case Position.Top:
      return "top";
    case Position.Right:
      return "right";
    case Position.Bottom:
      return "bottom";
    default:
      return "left";
  }
}

interface WireData extends Record<string, unknown> {
  path: string;
  color: string;
}

type WireEdge = Edge<WireData, "wire">;

/** Orthogonal wire with rounded corners and a dark outline so it stays readable over the board. */
function WireEdgeView({ data }: EdgeProps<WireEdge>) {
  const path = data?.path ?? "";
  const color = data?.color ?? "var(--color-fg-muted)";
  return (
    <>
      <path
        d={path}
        fill="none"
        stroke="var(--color-black)"
        strokeWidth={4.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  );
}

const nodeTypes = { part: PartNodeView };
const edgeTypes: EdgeTypes = { wire: WireEdgeView };

/**
 * One diagram part: its wokwi element at native size plus an invisible handle per pin, so edges end at the
 * real pin positions. Pushbutton cap and pot knob press through (`nodrag nopan` on the element, which acts
 * on any press); a transparent overlay with a hole over the control covers the rest of the part, so pressing
 * there drags the node instead of reaching the element.
 */
function PartNodeView({ data, selected }: NodeProps<PartNode>) {
  const mount = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    mount.current?.replaceChildren(data.el);
  }, [data.el]);

  const { control } = data;
  const hole =
    control &&
    `${control.x}px ${control.y}px, ${control.x}px ${control.y + control.height}px, ${control.x + control.width}px ${control.y + control.height}px, ${control.x + control.width}px ${control.y}px, ${control.x}px ${control.y}px`;
  return (
    <div
      className={`relative rounded-ctl outline-offset-4 ${selected ? "outline outline-1 outline-accent" : ""}`}
    >
      <div ref={mount} />
      {hole && (
        <div
          className="absolute inset-0"
          style={{ clipPath: `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${hole})` }}
        />
      )}
      {data.handles.map((h) => (
        <Handle
          key={h.id}
          id={h.id}
          type="source"
          position={h.position}
          isConnectable={false}
          style={{
            left: h.x,
            top: h.y,
            right: "auto",
            bottom: "auto",
            width: 1,
            height: 1,
            minWidth: 0,
            minHeight: 0,
            border: 0,
            background: "transparent",
            transform: "translate(-50%, -50%)",
            pointerEvents: "none",
          }}
        />
      ))}
    </div>
  );
}

interface StageProps {
  diagram: Diagram;
  bindings: readonly PartBinding[];
  /** PinLevel per Arduino pin. */
  levels: Uint8Array;
  /** Fraction of time high per pin (PWM brightness). */
  duty: Float32Array;
  /** Toggle frequency per pin in Hz (tone). */
  freq: Float32Array;
  /** Last high pulse width per pin in microseconds (servo). */
  pulseUs: Float32Array;
  /** Latest state per display part id. */
  displays: ReadonlyMap<string, DisplayState>;
  /** Latest latched NeoPixel colors per part id (RGB triples, 0-255). */
  neopixels: ReadonlyMap<string, Uint8Array>;
  onPin: (pin: number, high: boolean) => void;
  onAnalog: (pin: number, volts: number) => void;
  /** A part was moved or deleted on the canvas. */
  onChange: (next: Diagram) => void;
}

/**
 * React Flow canvas of @wokwi/elements web components (one node per part) with wires as edges between
 * pin handles. Dragging the background pans, wheel zooms, dragging a part moves it (wires follow; the new
 * position is saved on drop) and Delete removes the selected part.
 *
 * Press vs. move: the pushbutton cap and potentiometer knob always act (hold, turn) and never move the
 * part; grab any other point of them, or any other part, to move it. The slide switch is one piece: a
 * click toggles it, a drag of more than 4 px moves it instead.
 */
export function SimulatorStage({
  diagram,
  bindings,
  levels,
  duty,
  freq,
  pulseUs,
  displays,
  neopixels,
  onPin,
  onAnalog,
  onChange,
}: StageProps) {
  const holderRef = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, WokwiElement>());
  const [layout, setLayout] = useState<Layout | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<PartNode>([]);
  const suppressClick = useRef(false);
  const latest = useRef({ diagram, onPin, onAnalog, onChange });
  latest.current = { diagram, onPin, onAnalog, onChange };
  /** Knob and switch positions by part id, so rebuilding the elements after an edit keeps them. */
  const inputValues = useRef(new Map<string, number>());

  // Moving a part changes the diagram but not what the elements are, so only rebuild on these.
  const structureKey = useMemo(
    () => JSON.stringify(diagram.parts.map((p) => [p.id, p.type, p.attrs])),
    [diagram],
  );
  const bindingsKey = useMemo(() => JSON.stringify(bindings), [bindings]);

  // Create the elements for the current diagram, measure them, and wire up inputs.
  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    const { diagram } = latest.current;
    let cancelled = false;
    const cleanups: Array<() => void> = [];

    void (async () => {
      await import("@wokwi/elements");
      const created = new Map<string, WokwiElement>();
      const unsupported: string[] = [];
      for (const part of diagram.parts) {
        if (!customElements.get(part.type)) {
          unsupported.push(part.type);
          continue;
        }
        const spec = partSpec(part.type);
        const el = document.createElement(part.type) as WokwiElement;
        for (const [key, value] of Object.entries(part.attrs)) el.setAttribute(key, value);
        // The wokwi-led-ring element defaults to 16 pixels; keep it in sync with the binding default (8).
        if (spec?.kind === "neopixel" && part.attrs.pixels === undefined)
          el.setAttribute("pixels", spec.attrs.pixels ?? "");
        el.dataset.partId = part.id;
        const kept = inputValues.current.get(part.id);
        if (kept !== undefined) el.value = kept;
        el.style.display = "block";
        el.style.width = "max-content";
        const kind = spec?.kind;
        if (kind && CONTROL_SELECTOR[kind]) el.classList.add("nodrag", "nopan");
        created.set(part.id, el);
      }
      // Lit elements only render once connected; measure them off-canvas at native scale.
      holder.replaceChildren(...created.values());
      await Promise.all([...created.values()].map((el) => el.updateComplete ?? Promise.resolve()));
      if (cancelled) return;
      elements.current = created;

      const placed = new Map<string, PlacedPart>();
      for (const part of diagram.parts) {
        const el = created.get(part.id);
        if (!el) continue;
        const width = el.offsetWidth;
        const height = el.offsetHeight;
        const host = el.getBoundingClientRect();
        const kind = partSpec(part.type)?.kind;
        const selector = kind && CONTROL_SELECTOR[kind];
        const c = selector
          ? el.shadowRoot?.querySelector(selector)?.getBoundingClientRect()
          : undefined;
        placed.set(part.id, {
          width,
          height,
          pins: new Map(
            (el.pinInfo ?? []).map((p) => [
              p.name,
              { id: p.name, x: p.x, y: p.y, position: exitSide(p, width, height) },
            ]),
          ),
          control: c
            ? { x: c.left - host.left, y: c.top - host.top, width: c.width, height: c.height }
            : null,
        });
      }
      setLayout({ parts: placed, unsupported });

      for (const binding of bindings) {
        const el = created.get(binding.partId);
        if (!el) continue;
        const listen = (event: string, handler: () => void) => {
          el.addEventListener(event, handler);
          cleanups.push(() => el.removeEventListener(event, handler));
        };
        if (binding.kind === "pushbutton") {
          // Released buttons idle at the opposite level (the sketch is expected to use INPUT_PULLUP).
          const { pin, pressedHigh } = binding;
          latest.current.onPin(pin, !pressedHigh);
          listen("button-press", () => latest.current.onPin(pin, pressedHigh));
          listen("button-release", () => latest.current.onPin(pin, !pressedHigh));
        } else if (binding.kind === "slide-switch") {
          const send = () => {
            const value = Number(el.value ?? 0) ? 1 : 0;
            inputValues.current.set(binding.partId, value);
            latest.current.onPin(binding.pin, binding.levels[value]);
          };
          send();
          listen("input", send);
        } else if (binding.kind === "potentiometer") {
          const send = () => {
            const min = el.min ?? 0;
            const max = el.max ?? 1023;
            inputValues.current.set(binding.partId, Number(el.value ?? 0));
            latest.current.onAnalog(binding.pin, ((Number(el.value ?? 0) - min) / (max - min)) * 5);
          };
          send();
          listen("input", send);
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const cleanup of cleanups) cleanup();
      elements.current = new Map();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `bindings` is tracked through bindingsKey
  }, [structureKey, bindingsKey]);

  // Nodes follow the diagram; selection and measured sizes carry over from the previous nodes.
  useEffect(() => {
    if (!layout) return;
    const connected = new Set(diagram.connections.flatMap((c) => [c.from, c.to]));
    setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return diagram.parts.flatMap((part): PartNode[] => {
        const placed = layout.parts.get(part.id);
        const el = elements.current.get(part.id);
        if (!placed || !el) return [];
        const handles = [...placed.pins.values()].filter((h) =>
          connected.has(`${part.id}:${h.id}`),
        );
        return [
          {
            ...old.get(part.id),
            id: part.id,
            type: "part",
            position: { x: part.left, y: part.top },
            width: placed.width,
            height: placed.height,
            zIndex: 1,
            deletable: !isBoardType(part.type),
            data: { el, handles, control: placed.control },
          },
        ];
      });
    });
  }, [diagram, layout]);

  // Only part positions and connections affect routing; keep a string key so unrelated diagram
  // updates (pin levels, attrs, selection) reuse the routed paths.
  const connectionsKey = useMemo(() => JSON.stringify(diagram.connections), [diagram.connections]);
  // Wires follow React Flow's live node positions (drags, keyboard moves, views that don't
  // save the diagram), falling back to the diagram before nodes exist.
  const partPositions = useMemo(() => {
    const live = new Map(nodes.map((n) => [n.id, n.position]));
    const positions = new Map<string, Point>();
    for (const part of diagram.parts) {
      positions.set(part.id, live.get(part.id) ?? { x: part.left, y: part.top });
    }
    return positions;
  }, [diagram.parts, nodes]);
  const positionsKey = useMemo(() => {
    let key = "";
    for (const [id, p] of partPositions) key += `${id}:${p.x.toFixed(2)},${p.y.toFixed(2)}|`;
    return key;
  }, [partPositions]);

  const edges = useMemo((): Edge[] => {
    if (!layout) return [];
    const obstacles: WireRect[] = [];
    const obstacleIndex = new Map<string, number>();
    for (const part of diagram.parts) {
      const placed = layout.parts.get(part.id);
      const position = partPositions.get(part.id);
      if (!placed || !position) continue;
      obstacleIndex.set(part.id, obstacles.length);
      obstacles.push({
        x: position.x,
        y: position.y,
        width: placed.width,
        height: placed.height,
      });
    }

    const routed: Array<{
      index: number;
      connection: Diagram["connections"][number];
      source: string;
      sourcePin: string;
      target: string;
      targetPin: string;
    }> = [];
    const requests: WireRequest[] = [];
    diagram.connections.forEach((connection, index) => {
      // Wokwi hides wires with an empty color; they still connect pins electrically.
      if (connection.color === "") return;
      const [source = "", sourcePin = ""] = connection.from.split(":");
      const [target = "", targetPin = ""] = connection.to.split(":");
      const sourcePart = layout.parts.get(source);
      const targetPart = layout.parts.get(target);
      const sourcePinInfo = sourcePart?.pins.get(sourcePin);
      const targetPinInfo = targetPart?.pins.get(targetPin);
      const sourceObstacle = obstacleIndex.get(source);
      const targetObstacle = obstacleIndex.get(target);
      const sourcePos = partPositions.get(source);
      const targetPos = partPositions.get(target);
      if (
        !sourcePinInfo ||
        !targetPinInfo ||
        sourceObstacle === undefined ||
        targetObstacle === undefined ||
        !sourcePos ||
        !targetPos
      )
        return;
      routed.push({ index, connection, source, sourcePin, target, targetPin });
      requests.push({
        from: {
          x: sourcePos.x + sourcePinInfo.x,
          y: sourcePos.y + sourcePinInfo.y,
          side: wireSide(sourcePinInfo.position),
        },
        to: {
          x: targetPos.x + targetPinInfo.x,
          y: targetPos.y + targetPinInfo.y,
          side: wireSide(targetPinInfo.position),
        },
        fromObstacle: sourceObstacle,
        toObstacle: targetObstacle,
        route: connection.route,
      });
    });

    const routes = routeWires(requests, obstacles);
    return routed.map(({ index, connection, source, sourcePin, target, targetPin }, r) => ({
      id: String(index),
      source,
      sourceHandle: sourcePin,
      target,
      targetHandle: targetPin,
      type: "wire",
      zIndex: 0,
      selectable: false,
      focusable: false,
      deletable: false,
      data: {
        path: wirePath(routes[r] ?? [], 4),
        color: wireColor(connection.color),
      },
    }));
    // connectionsKey/positionsKey stand in for the diagram/positions read above.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- routing memo keyed by geometry
  }, [layout, connectionsKey, positionsKey]);

  // Reflect pin activity onto output parts (and the board's on-board D13 LED).
  useEffect(() => {
    const level = (pin: number | null) => (pin === null ? 0 : (duty[pin] ?? 0));
    for (const binding of bindings) {
      const el = elements.current.get(binding.partId);
      if (!el) continue;
      if (binding.kind === "led") {
        const brightness = binding.activeLow ? 1 - level(binding.pin) : level(binding.pin);
        el.value = brightness > 0.002;
        el.brightness = brightness;
      } else if (binding.kind === "rgb-led") {
        const [r, g, b] = binding.channels;
        el.ledRed = level(r);
        el.ledGreen = level(g);
        el.ledBlue = level(b);
      } else if (binding.kind === "neopixel") {
        const colors = neopixels.get(binding.partId);
        for (let i = 0; i < binding.pixels; i++) {
          const offset = i * 3;
          el.setPixel?.(i, {
            r: (colors?.[offset] ?? 0) / 255,
            g: (colors?.[offset + 1] ?? 0) / 255,
            b: (colors?.[offset + 2] ?? 0) / 255,
          });
        }
      } else if (binding.kind === "buzzer") {
        el.hasSignal = (freq[binding.pin] ?? 0) > 0;
      } else if (binding.kind === "photoresistor") {
        el.ledPower = true;
      } else if (binding.kind === "servo") {
        el.angle = servoAngle(pulseUs[binding.pin] ?? 0);
      } else if (binding.kind === "seven-segment") {
        const mask = sevenSegmentMask(
          binding.segments.map((pin) => (pin === null ? null : (duty[pin] ?? 0))),
          binding.commonAnode,
        );
        el.values = sevenSegmentValues(mask);
      }
    }
    for (const part of diagram.parts) {
      if (!isBoardType(part.type)) continue;
      const el = elements.current.get(part.id);
      if (!el) continue;
      el.ledPower = true;
      el.led13 = levels[13] === PinLevel.High;
    }
  }, [levels, duty, freq, pulseUs, neopixels, bindings, diagram, layout]);

  const flowRef = useRef<ReactFlowInstance<PartNode, Edge> | null>(null);
  const prevPartIdsRef = useRef<Set<string> | null>(null);

  // Re-fit the viewport when a new part is added so it doesn't clip off-screen.
  useEffect(() => {
    if (!layout) return;
    const currentIds = new Set(diagram.parts.map((p) => p.id));
    const prevIds = prevPartIdsRef.current;
    prevPartIdsRef.current = currentIds;
    if (!prevIds) return;
    const hasNewPart = [...currentIds].some((id) => !prevIds.has(id));
    if (!hasNewPart) return;
    const frame = requestAnimationFrame(() => {
      void flowRef.current?.fitView({ ...FIT_OPTIONS, duration: 200 });
    });
    return () => cancelAnimationFrame(frame);
  }, [diagram.parts, layout]);

  // Reflect I2C display state onto LCD characters/cursor and the OLED framebuffer.
  useEffect(() => {
    for (const [partId, state] of displays) {
      const el = elements.current.get(partId);
      if (!el) continue;
      if (state.kind === "lcd1602") {
        const characters = new Uint8Array(32);
        for (let i = 0; i < 32; i++) {
          characters[i] = state.displayOn ? (state.characters[i] ?? 0x20) : 0x20;
        }
        el.characters = characters;
        el.cursor = state.displayOn && state.cursor;
        el.blink = state.displayOn && state.blink;
        el.cursorX = state.cursorX;
        el.cursorY = state.cursorY;
        el.backlight = state.backlight;
      } else {
        applyOled(el, state);
      }
    }
  }, [displays, layout]);

  return (
    <div
      className="absolute inset-0"
      // The click that ends a drag must not toggle a slide switch.
      onClickCapture={(e) => {
        if (suppressClick.current) e.stopPropagation();
      }}
    >
      <div ref={holderRef} className="pointer-events-none invisible absolute top-0 left-0" />
      {layout && (
        <ReactFlow
          onInit={(instance) => {
            flowRef.current = instance;
          }}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          nodeDragThreshold={DRAG_THRESHOLD}
          zIndexMode="manual"
          elevateNodesOnSelect={false}
          elevateEdgesOnSelect={false}
          onNodeDragStart={() => (suppressClick.current = true)}
          onNodeDragStop={(_, __, dragged) => {
            setTimeout(() => (suppressClick.current = false), 0);
            const moved = dragged.reduce(
              (d, n) => movePart(d, n.id, Math.round(n.position.x), Math.round(n.position.y)),
              latest.current.diagram,
            );
            latest.current.onChange(moved);
          }}
          onNodesDelete={(deleted) =>
            latest.current.onChange(
              deleted.reduce((d, n) => removePart(d, n.id), latest.current.diagram),
            )
          }
          deleteKeyCode="Delete"
          nodesConnectable={false}
          connectionMode={ConnectionMode.Loose}
          edgesFocusable={false}
          zoomOnDoubleClick={false}
          minZoom={0.15}
          maxZoom={4}
          attributionPosition="bottom-left"
          fitView
          fitViewOptions={FIT_OPTIONS}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
          <Controls
            showInteractive={false}
            fitViewOptions={FIT_OPTIONS}
            position="bottom-right"
            orientation="horizontal"
          />
          {layout.unsupported.length > 0 && (
            <Panel position="top-right" className="max-w-[60%] text-label text-fg-dim">
              Not shown (unsupported): {layout.unsupported.join(", ")}
            </Panel>
          )}
        </ReactFlow>
      )}
    </div>
  );
}
