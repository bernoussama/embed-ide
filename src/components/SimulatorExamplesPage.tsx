import { useEffect, useRef, useState } from "react";
import { SIMULATOR_EXAMPLES, type SimulatorExample } from "../simulator/examples.ts";
import { useSimulator } from "../simulator/use-simulator.ts";
import { Button, cx, IconButton, Panel, TextInput } from "../ui/primitives.tsx";
import { ChipIcon, TrashIcon } from "./icons.tsx";
import { SimulatorPane } from "./SimulatorPane.tsx";

const MAX_SERIAL_LOG_CHARS = 100_000;

function appendCapped(prev: string, next: string): string {
  const combined = `${prev}${next}`;
  if (combined.length <= MAX_SERIAL_LOG_CHARS) return combined;
  return combined.slice(combined.length - MAX_SERIAL_LOG_CHARS);
}

/** Simulator-only view for browsers without JSPI, running bundled prebuilt AVR examples. */
export function SimulatorExamplesPage({ onBack }: { onBack: () => void }) {
  const [serialLogs, setSerialLogs] = useState("");
  const [serialInput, setSerialInput] = useState("");
  const [sideTab, setSideTab] = useState<"serial" | "code">("serial");
  const serialEndRef = useRef<HTMLDivElement | null>(null);

  const simulator = useSimulator(
    (text) => setSerialLogs((prev) => appendCapped(prev, text)),
    (name) =>
      setSerialLogs((prev) =>
        appendCapped(
          prev,
          `${prev && !prev.endsWith("\n") ? "\n" : ""}--- Simulator: ${name} ---\n`,
        ),
      ),
  );
  const [example, setExample] = useState<SimulatorExample>(SIMULATOR_EXAMPLES[0]!);

  useEffect(() => {
    if (sideTab === "serial") {
      serialEndRef.current?.scrollIntoView({ block: "end" });
    }
  }, [serialLogs, sideTab]);

  const runExample = (next: SimulatorExample) => {
    setExample(next);
    if (next.id === "serial") setSideTab("serial");
    simulator.runHex(next.hex, next.programName);
  };

  const handleSendSerial = (event: React.FormEvent) => {
    event.preventDefault();
    if (!serialInput || !simulator.loaded) return;
    const payload = serialInput.endsWith("\n") ? serialInput : `${serialInput}\n`;
    setSerialInput("");
    simulator.sendSerial(payload);
  };

  const sourceLines = example.source.replace(/\n$/, "").split(/\r?\n/);

  return (
    <div className="flex h-dvh flex-col bg-chrome text-ui text-fg">
      <header className="flex h-10 shrink-0 items-center gap-2 px-2.5">
        <span className="flex items-center gap-1.5 text-ui font-semibold text-fg-bright">
          <ChipIcon size={16} className="text-accent-fg" />
          embed-ide
        </span>
        <span className="text-fg-muted">Simulator examples</span>
        <Button className="ml-auto" onClick={onBack}>
          Back
        </Button>
      </header>
      <div className="mx-1.5 mb-1.5 flex min-h-0 flex-1 flex-col gap-1.5 lg:flex-row">
        <Panel className="min-h-0 flex-1">
          <SimulatorPane
            sim={simulator}
            diagram={example.diagram}
            diagramSource="example"
            diagramError={null}
            diagramSaveError={null}
            onDiagramChange={() => {}}
            canRun={true}
            hasBuild={false}
            runTitle="Run the selected example"
            onRunBuild={() => runExample(example)}
            headerTitle="Simulator examples"
            examples={SIMULATOR_EXAMPLES.map((item) => ({ id: item.id, label: item.label }))}
            activeExampleId={example.id}
            onSelectExample={(id) => {
              const next = SIMULATOR_EXAMPLES.find((item) => item.id === id);
              if (next) runExample(next);
            }}
          />
        </Panel>

        <Panel className="flex h-64 min-h-0 shrink-0 flex-col lg:h-auto lg:w-[420px]">
          <div className="flex h-[35px] shrink-0 items-center justify-between gap-2 border-b border-border px-2">
            <div className="flex h-full items-center gap-1">
              {(
                [
                  ["serial", "Serial Monitor"],
                  ["code", example.sourceFileName],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSideTab(id)}
                  className={cx(
                    "relative flex h-full items-center px-2 text-xs font-medium",
                    sideTab === id ? "text-fg-bright" : "text-fg-muted hover:text-fg",
                  )}
                >
                  {label}
                  {sideTab === id && (
                    <span className="absolute inset-x-1 bottom-0 h-px bg-accent" />
                  )}
                </button>
              ))}
            </div>
            {sideTab === "serial" && (
              <IconButton label="Clear serial output" onClick={() => setSerialLogs("")}>
                <TrashIcon size={13} />
              </IconButton>
            )}
          </div>

          <div className="shrink-0 border-b border-border px-3 py-1.5 text-xs text-fg-muted">
            {example.description}
          </div>

          {sideTab === "serial" ? (
            <>
              <pre className="min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-[13px] leading-[19px] whitespace-pre-wrap text-fg select-text">
                {serialLogs ||
                  "Press Run or pick an example to see Serial output from the simulated Arduino Uno."}
                <div ref={serialEndRef} />
              </pre>
              <form
                onSubmit={handleSendSerial}
                className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-1.5"
              >
                <TextInput
                  value={serialInput}
                  onChange={(e) => setSerialInput(e.target.value)}
                  disabled={!simulator.loaded}
                  placeholder={
                    simulator.loaded
                      ? "Send text to simulated Serial (Enter)…"
                      : "Start an example to send Serial input"
                  }
                  className="h-7 flex-1 font-mono text-xs"
                />
                <Button type="submit" disabled={!simulator.loaded || !serialInput}>
                  Send
                </Button>
              </form>
            </>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto bg-card py-2 font-mono text-[13px] leading-[20px] text-fg select-text">
              <div className="min-w-fit">
                {sourceLines.map((line, index) => (
                  <div key={index} className="flex">
                    <span className="w-10 shrink-0 pr-3 text-right text-fg-dim select-none">
                      {index + 1}
                    </span>
                    <span className="pr-3 whitespace-pre">{line || " "}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
