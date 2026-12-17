import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isBoardType, resolveBindings, type Diagram } from "../simulator/diagram.ts";
import type { DisplayConfig } from "../simulator/display-state.ts";
import { clampHcSr04Distance, luxToVolts } from "../simulator/parts.ts";
import type { HcSr04Config } from "../simulator/protocol.ts";
import { useBuzzerAudio } from "../simulator/use-buzzer-audio.ts";
import type { SimulatorController } from "../simulator/use-simulator.ts";
import { Button, Callout, IconButton, StatusDot, ViewHeader } from "../ui/primitives.tsx";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  PlayIcon,
  RefreshIcon,
  StopIcon,
  UploadIcon,
  VolumeIcon,
  VolumeOffIcon,
} from "./icons.tsx";
import { SimulatorParts } from "./SimulatorParts.tsx";

// The web components are ~450 KB; only load them once the simulator is opened.
const SimulatorStage = lazy(() =>
  import("./SimulatorStage.tsx").then((m) => ({ default: m.SimulatorStage })),
);

export interface SimulatorExampleOption {
  id: string;
  label: string;
}

interface SimulatorPaneProps {
  sim: SimulatorController;
  diagram: Diagram;
  /** "default" or the path of the workspace diagram.json in use. */
  diagramSource: string;
  diagramError: string | null;
  /** Why the last diagram edit wasn't written to diagram.json (it is kept in memory). */
  diagramSaveError: string | null;
  /** Applies a user edit (add / remove / rewire a part) and saves it. */
  onDiagramChange: (next: Diagram) => void;
  /** The VM is ready and nothing else is building or flashing. */
  canRun: boolean;
  /** The last build produced a simulatable (AVR) hex; otherwise Run builds first. */
  hasBuild: boolean;
  onRunBuild: () => void;
  runTitle?: string;
  /** Bundled simulator examples to show as buttons, e.g. when JSPI is unavailable. */
  examples?: readonly SimulatorExampleOption[];
  activeExampleId?: string;
  onSelectExample?: (id: string) => void;
  /** Replaces the "Simulator" header title, e.g. with the right sidebar tabs. */
  headerTitle?: ReactNode;
  /** Closes the sidebar; the loaded program keeps running. Omit to hide the close button. */
  onClose?: () => void;
}

/** Simulated board and parts with Run / Pause / Reset controls and a speed readout. */
export function SimulatorPane({
  sim,
  diagram,
  diagramSource,
  diagramError,
  diagramSaveError,
  onDiagramChange,
  canRun,
  hasBuild,
  onRunBuild,
  runTitle,
  examples,
  activeExampleId,
  onSelectExample,
  headerTitle,
  onClose,
}: SimulatorPaneProps) {
  const bindings = useMemo(() => resolveBindings(diagram), [diagram]);
  const fileRef = useRef<HTMLInputElement>(null);
  const { stats, setAnalog, setHcSr04, setDisplays, setNeopixels } = sim;
  const [muted, setMuted] = useState(false);
  const [partsOpen, setPartsOpen] = useState(false);
  const [lux, setLux] = useState<ReadonlyMap<string, number>>(new Map());
  const [distance, setDistance] = useState<ReadonlyMap<string, number>>(new Map());

  // Tell the worker which pins carry NeoPixel data so it can decode them on latch.
  useEffect(() => {
    setNeopixels(
      bindings.flatMap((b) =>
        b.kind === "neopixel" ? [{ partId: b.partId, pin: b.pin, pixels: b.pixels }] : [],
      ),
    );
  }, [bindings, setNeopixels]);

  // Light sensors are driven from the slider in the parts list rather than from the stage.
  useEffect(() => {
    for (const binding of bindings) {
      if (binding.kind !== "photoresistor") continue;
      const part = diagram.parts.find((p) => p.id === binding.partId);
      setAnalog(binding.pin, luxToVolts(lux.get(binding.partId) ?? Number(part?.attrs.lux ?? 500)));
    }
  }, [bindings, diagram, lux, setAnalog]);

  // HC-SR04 sensors get their distance from the parts list slider.
  useEffect(() => {
    const sensors: HcSr04Config[] = bindings.flatMap((binding) => {
      if (binding.kind !== "hc-sr04") return [];
      const part = diagram.parts.find((p) => p.id === binding.partId);
      const cm = distance.get(binding.partId) ?? Number(part?.attrs.distance ?? 50);
      return [{ trig: binding.trig, echo: binding.echo, distanceCm: clampHcSr04Distance(cm) }];
    });
    setHcSr04(sensors);
  }, [bindings, diagram, distance, setHcSr04]);

  const displayConfigs = useMemo(
    () =>
      bindings.flatMap((binding): DisplayConfig[] =>
        binding.kind === "lcd1602" || binding.kind === "ssd1306"
          ? [{ partId: binding.partId, kind: binding.kind, address: binding.address }]
          : [],
      ),
    [bindings],
  );
  useEffect(() => {
    setDisplays(displayConfigs);
  }, [displayConfigs, setDisplays]);

  const buzzers = bindings.flatMap((b) => (b.kind === "buzzer" ? [sim.freq[b.pin] ?? 0] : []));
  useBuzzerAudio(buzzers, !muted && sim.loaded && stats.running);

  const loadFile = async (file: File) => {
    sim.runHex(await file.text(), file.name);
  };

  const status = !sim.loaded
    ? "No program loaded"
    : stats.running
      ? `Running · ${Math.round(stats.speedPct)}% of real time`
      : "Paused";

  return (
    <>
      <ViewHeader
        title={headerTitle ?? "Simulator"}
        actions={
          onClose && (
            <IconButton label="Close sidebar" onClick={onClose}>
              <CloseIcon size={14} />
            </IconButton>
          )
        }
      />

      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 pb-2">
        {sim.loaded ? (
          <Button
            variant="primary"
            icon={stats.running ? <StopIcon size={11} /> : <PlayIcon size={11} />}
            onClick={stats.running ? sim.pause : sim.start}
          >
            {stats.running ? "Pause" : "Run"}
          </Button>
        ) : (
          <Button
            variant="primary"
            icon={<PlayIcon size={11} />}
            disabled={!canRun}
            data-pin="run"
            onClick={onRunBuild}
            title={runTitle ?? (hasBuild ? "Run the last build" : "Build the sketch, then run it")}
          >
            Run
          </Button>
        )}
        <Button icon={<RefreshIcon size={12} />} disabled={!sim.loaded} onClick={sim.reset}>
          Reset
        </Button>
        {sim.loaded && (
          <Button
            variant="ghost"
            disabled={!canRun || !hasBuild}
            data-pin="reload"
            onClick={onRunBuild}
            title="Load the last build again"
          >
            Reload build
          </Button>
        )}
        <Button
          variant="ghost"
          icon={<UploadIcon size={12} />}
          onClick={() => fileRef.current?.click()}
        >
          Load .hex…
        </Button>
        {sim.loaded && (
          <Button
            variant="ghost"
            onClick={sim.unload}
            title="Stop and unload the program; Serial Monitor goes back to the board"
          >
            Unload
          </Button>
        )}
        {buzzers.length > 0 && (
          <IconButton
            label={muted ? "Unmute buzzer" : "Mute buzzer"}
            active={muted}
            onClick={() => setMuted((m) => !m)}
            className="ml-auto"
          >
            {muted ? <VolumeOffIcon size={14} /> : <VolumeIcon size={14} />}
          </IconButton>
        )}
        <input
          ref={fileRef}
          type="file"
          accept=".hex,.ihx"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void loadFile(file);
          }}
        />
      </div>

      {examples && examples.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-1.5">
          <span className="text-label uppercase text-fg-muted">Examples</span>
          {examples.map((example) => (
            <Button
              key={example.id}
              variant={example.id === activeExampleId ? "secondary" : "ghost"}
              onClick={() => onSelectExample?.(example.id)}
            >
              {example.label}
            </Button>
          ))}
        </div>
      )}

      <div data-pin="stage" className="relative min-h-0 flex-1">
        <Suspense fallback={null}>
          <SimulatorStage
            diagram={diagram}
            bindings={bindings}
            levels={sim.levels}
            duty={sim.duty}
            freq={sim.freq}
            pulseUs={sim.pulseUs}
            displays={sim.displays}
            neopixels={sim.neopixels}
            onPin={sim.setPin}
            onAnalog={sim.setAnalog}
            onChange={onDiagramChange}
          />
        </Suspense>
        <div className="pointer-events-none absolute inset-2 flex flex-col items-start gap-1 *:pointer-events-auto">
          <Button
            variant="secondary"
            aria-expanded={partsOpen}
            icon={partsOpen ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
            onClick={() => setPartsOpen((open) => !open)}
          >
            Parts ({diagram.parts.filter((p) => !isBoardType(p.type)).length})
          </Button>
          {partsOpen && (
            <div className="flex max-h-[40%] min-h-0 w-full flex-col overflow-hidden rounded-card border border-border-strong bg-card shadow-popover">
              <SimulatorParts
                diagram={diagram}
                onChange={onDiagramChange}
                lux={lux}
                onLux={(id, value) => setLux((m) => new Map(m).set(id, value))}
                distance={distance}
                onDistance={(id, value) => setDistance((m) => new Map(m).set(id, value))}
              />
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-col gap-1.5 border-t border-border px-3 py-2">
        {sim.error && <Callout tone="err">{sim.error}</Callout>}
        {diagramError && (
          <Callout tone="warn">diagram.json: {diagramError}. Using the default diagram.</Callout>
        )}
        {diagramSaveError && (
          <Callout tone="warn">
            Couldn't save diagram.json ({diagramSaveError}). Part changes are kept until you reload.
          </Callout>
        )}
        <div className="flex items-center gap-2 text-xs text-fg-muted">
          <StatusDot tone={!sim.loaded ? "neutral" : stats.running ? "ok" : "warn"} />
          <span className="min-w-0 truncate">{status}</span>
          {sim.loaded && (
            <span
              className="ml-auto shrink-0 font-mono whitespace-nowrap text-fg"
              title="Simulated time since reset"
            >
              {stats.simSeconds.toFixed(2)} s
            </span>
          )}
        </div>
        <p className="text-label text-fg-dim">
          Alpha, still in development. Behavior may differ from real hardware.{" "}
          <a
            href="https://github.com/bernoussama/embed-ide/issues"
            target="_blank"
            rel="noreferrer"
            className="text-accent-fg hover:underline"
          >
            Report an issue
          </a>
        </p>
        <div className="truncate text-label text-fg-dim">
          {sim.programName ?? "Build an AVR board (Uno, Nano), then run it here."} · diagram:{" "}
          {diagramSource}
        </div>
      </div>
    </>
  );
}
