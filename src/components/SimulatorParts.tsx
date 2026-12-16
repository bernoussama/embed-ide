import type { CSSProperties } from "react";
import {
  addPart,
  isBoardType,
  partSignalPins,
  removePart,
  setPartPin,
  type Diagram,
  type DiagramPart,
} from "../simulator/diagram.ts";
import {
  HC_SR04_MAX_DISTANCE_CM,
  HC_SR04_MIN_DISTANCE_CM,
  PART_SPECS,
  partSpec,
  type PartKind,
  type PartSpec,
} from "../simulator/parts.ts";
import { pinDisplayName, pinsForClass } from "../simulator/pins.ts";
import { IconButton, Select } from "../ui/primitives.tsx";
import { TrashIcon } from "./icons.tsx";

/** Light sensor slider range, as log10(lux): 0.1 lx (dark room) to 100 000 lx (direct sun). */
const LUX_LOG_MIN = -1;
const LUX_LOG_MAX = 5;

interface SimulatorPartsProps {
  diagram: Diagram;
  onChange: (next: Diagram) => void;
  /** Light level per light-sensor part id. */
  lux: ReadonlyMap<string, number>;
  onLux: (partId: string, lux: number) => void;
  /** Distance in cm per HC-SR04 part id. */
  distance: ReadonlyMap<string, number>;
  onDistance: (partId: string, distanceCm: number) => void;
}

/** Arduino pins for a new part: the first valid pins nothing else uses yet (reusing pins if all are taken). */
function pickFreePins(diagram: Diagram, spec: PartSpec): number[] {
  const used = new Set(diagram.parts.flatMap((p) => partSignalPins(diagram, p)));
  return spec.signals.map((signal) => {
    const candidates = pinsForClass(signal.pinClass);
    const pin = candidates.find((c) => !used.has(c)) ?? candidates[0]!;
    used.add(pin);
    return pin;
  });
}

/** Parts of the diagram with pin pickers and remove buttons, plus an "Add part" picker. Shown in a floating panel. */
export function SimulatorParts({
  diagram,
  onChange,
  lux,
  onLux,
  distance,
  onDistance,
}: SimulatorPartsProps) {
  const parts = diagram.parts.filter((p) => !isBoardType(p.type));
  const hasBoard = parts.length < diagram.parts.length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ul className="min-h-0 overflow-y-auto">
        {parts.map((part) => (
          <PartRow
            key={part.id}
            part={part}
            diagram={diagram}
            onChange={onChange}
            lux={lux.get(part.id) ?? Number(part.attrs.lux ?? 500)}
            onLux={(value) => onLux(part.id, value)}
            distance={distance.get(part.id) ?? Number(part.attrs.distance ?? 50)}
            onDistance={(value) => onDistance(part.id, value)}
          />
        ))}
      </ul>
      <div className="shrink-0 px-3 pt-1 pb-2">
        <Select
          aria-label="Add part"
          value=""
          disabled={!hasBoard}
          title={
            hasBoard
              ? "Add a part wired to free pins; change the pins in its row"
              : "The diagram has no Arduino board"
          }
          onChange={(e) => {
            const spec = PART_SPECS.find((s) => s.kind === (e.target.value as PartKind));
            if (spec) onChange(addPart(diagram, spec.kind, pickFreePins(diagram, spec)).diagram);
          }}
        >
          <option value="">Add part…</option>
          {PART_SPECS.map((spec) => (
            <option key={spec.kind} value={spec.kind}>
              {spec.label}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

function PartRow({
  part,
  diagram,
  onChange,
  lux,
  onLux,
  distance,
  onDistance,
}: {
  part: DiagramPart;
  diagram: Diagram;
  onChange: (next: Diagram) => void;
  lux: number;
  onLux: (lux: number) => void;
  distance: number;
  onDistance: (distanceCm: number) => void;
}) {
  const spec = partSpec(part.type);
  const pins = partSignalPins(diagram, part);
  const luxLog = Math.log10(Math.max(0.1, lux));
  // Parts with several pins (RGB LED) get their pickers on a second line to fit narrow sidebars.
  const multiPin = (spec?.signals.length ?? 0) > 1;
  const pinPickers = spec?.signals.map((signal, i) => (
    <label key={signal.pin} className="flex shrink-0 items-center gap-1 text-xs text-fg-muted">
      {signal.label}
      <div className="w-16">
        <Select
          aria-label={`${part.id} ${signal.label || "pin"}`}
          className="h-6 pr-0 pl-1.5 font-mono text-xs"
          value={pins[i] ?? ""}
          onChange={(e) =>
            onChange(setPartPin(diagram, part.id, signal.pin, Number(e.target.value)))
          }
        >
          {pins[i] === null && <option value="">—</option>}
          {pinsForClass(signal.pinClass).map((pin) => (
            <option key={pin} value={pin}>
              {pinDisplayName(pin)}
            </option>
          ))}
        </Select>
      </div>
    </label>
  ));

  return (
    <li className="px-3 py-0.5 hover:bg-hover" data-part-row={part.id}>
      <div className="flex h-7 items-center gap-1.5">
        <div
          className="min-w-0 flex-1 truncate text-ui"
          title={spec?.hint ?? `${part.type} is not simulated`}
        >
          {spec?.label ?? part.type}
          <span className="ml-1.5 font-mono text-xs text-fg-dim">{part.id}</span>
        </div>
        {!multiPin && pinPickers}
        <IconButton
          label={`Remove ${part.id}`}
          onClick={() => onChange(removePart(diagram, part.id))}
        >
          <TrashIcon size={13} />
        </IconButton>
      </div>
      {multiPin && (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pb-1">{pinPickers}</div>
      )}
      {spec?.kind === "photoresistor" && (
        <div className="flex items-center gap-2 pb-1.5">
          <input
            type="range"
            min={LUX_LOG_MIN}
            max={LUX_LOG_MAX}
            step={0.01}
            value={luxLog}
            aria-label={`${part.id} light level`}
            className="vs-machine-slider min-w-0 flex-1"
            style={
              {
                "--fill-pct": `${((luxLog - LUX_LOG_MIN) / (LUX_LOG_MAX - LUX_LOG_MIN)) * 100}%`,
              } as CSSProperties
            }
            onChange={(e) => onLux(Number((10 ** Number(e.target.value)).toPrecision(2)))}
          />
          <span className="w-16 shrink-0 text-right font-mono text-xs text-fg">
            {formatLux(lux)}
          </span>
        </div>
      )}
      {spec?.kind === "hc-sr04" && (
        <div className="flex items-center gap-2 pb-1.5">
          <input
            type="range"
            min={HC_SR04_MIN_DISTANCE_CM}
            max={HC_SR04_MAX_DISTANCE_CM}
            step={1}
            value={distance}
            aria-label={`${part.id} distance`}
            className="vs-machine-slider min-w-0 flex-1"
            style={
              {
                "--fill-pct": `${((distance - HC_SR04_MIN_DISTANCE_CM) / (HC_SR04_MAX_DISTANCE_CM - HC_SR04_MIN_DISTANCE_CM)) * 100}%`,
              } as CSSProperties
            }
            onChange={(e) => onDistance(Number(e.target.value))}
          />
          <span className="w-16 shrink-0 text-right font-mono text-xs text-fg">
            {Math.round(distance)} cm
          </span>
        </div>
      )}
    </li>
  );
}

function formatLux(lux: number): string {
  return lux >= 1000
    ? `${Math.round(lux / 100) / 10}k lx`
    : `${lux < 10 ? lux.toFixed(1) : Math.round(lux)} lx`;
}
