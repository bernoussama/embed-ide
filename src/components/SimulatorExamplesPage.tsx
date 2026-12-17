import { useState } from "react";
import { SIMULATOR_EXAMPLES, type SimulatorExample } from "../simulator/examples.ts";
import { useSimulator } from "../simulator/use-simulator.ts";
import { Button, Panel } from "../ui/primitives.tsx";
import { ChipIcon } from "./icons.tsx";
import { SimulatorPane } from "./SimulatorPane.tsx";

/** Simulator-only view for browsers without JSPI, running bundled prebuilt AVR examples. */
export function SimulatorExamplesPage({ onBack }: { onBack: () => void }) {
  const simulator = useSimulator(
    () => {},
    () => {},
  );
  const [example, setExample] = useState<SimulatorExample>(SIMULATOR_EXAMPLES[0]!);

  const runExample = (next: SimulatorExample) => {
    setExample(next);
    simulator.runHex(next.hex, next.programName);
  };

  return (
    <div className="flex h-screen flex-col bg-chrome text-ui text-fg">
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
      <Panel className="mx-1.5 mb-1.5 min-h-0 flex-1">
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
    </div>
  );
}
