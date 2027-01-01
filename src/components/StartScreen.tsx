import { useState, type ReactNode } from "react";
import { matchStartOptions, START_OPTIONS, type StartOption } from "../fs/start-options.ts";
import { Button, Callout, TextInput } from "../ui/primitives.tsx";
import { ChipIcon, FolderOpenIcon, PlusIcon, UploadIcon } from "./icons.tsx";
import { isNarrowScreen } from "./MobileWorkbench.tsx";

export interface RecentProject {
  key: string;
  name: string;
  detail: string;
  onOpen: () => void;
}

/**
 * First screen: describe a project to find a matching example, start a blank sketch,
 * open a project, or reopen a recent one. The workbench owns every action.
 */
export function StartScreen({
  onPick,
  onBlank,
  onOpenFolder,
  onOpenZip,
  recent,
  notice,
  toolsError,
  onRetryTools,
  status,
}: {
  onPick: (option: StartOption) => void;
  onBlank: () => void;
  onOpenFolder: () => void;
  onOpenZip: () => void;
  recent: readonly RecentProject[];
  /** Result of the last action, e.g. why an import failed or that it is saving. */
  notice?: string | null;
  /** Why the build tools failed to start; shown at the top because nothing compiles without them. */
  toolsError?: string | null;
  onRetryTools: () => void;
  /** Build tools state, shown at the bottom. */
  status?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const searching = query.trim().length > 0;
  const shown = searching ? matchStartOptions(query) : START_OPTIONS;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <main className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 pt-[10vh] pb-10">
        <header className="grid gap-1.5">
          <h1 className="flex items-center gap-2 text-2xl font-semibold text-fg-bright">
            <ChipIcon size={22} className="text-accent-fg" />
            embed-ide
          </h1>
          <p className="text-ui text-fg-muted">
            Write, compile and flash Arduino firmware in the browser. Linux and the toolchains run
            in this tab, so there is nothing to install.
          </p>
        </header>

        <form
          className="grid gap-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (searching && shown[0]) onPick(shown[0]);
          }}
        >
          <label htmlFor="start-query" className="text-sm font-semibold text-fg-bright">
            What are you building?
          </label>
          <TextInput
            id="start-query"
            // On phones focusing would open the keyboard over the examples.
            autoFocus={!isNarrowScreen()}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Blink an LED on an ESP32, read a button, Rust on RP2040…"
            className="h-10 text-sm"
            autoComplete="off"
          />
          {notice && (
            <div role="status">
              <Callout>{notice}</Callout>
            </div>
          )}
          {toolsError && (
            <div role="alert" className="grid justify-items-start gap-2">
              <Callout tone="err">{toolsError}</Callout>
              <Button onClick={onRetryTools}>Retry</Button>
            </div>
          )}
          <div>
            <Button icon={<PlusIcon size={13} />} onClick={onBlank}>
              Blank sketch
            </Button>
          </div>
        </form>

        <section className="grid gap-2">
          <h2 className="text-label font-semibold tracking-wider text-fg-muted uppercase">
            Open a project
          </h2>
          <div className="flex flex-wrap gap-1.5">
            <Button icon={<FolderOpenIcon size={13} />} onClick={onOpenFolder}>
              Open Folder
            </Button>
            <Button icon={<UploadIcon size={13} />} onClick={onOpenZip}>
              Open .zip
            </Button>
          </div>
          <p className="text-xs text-fg-muted">
            Arduino sketches, PlatformIO projects, Cargo projects, and Wokwi projects with a
            diagram.json.
          </p>
        </section>

        <section className="grid gap-2">
          <h2 className="text-label font-semibold tracking-wider text-fg-muted uppercase">
            {searching ? "Matches" : "Examples"}
          </h2>
          {shown.length === 0 ? (
            <p className="text-ui text-fg-muted">
              No example matches. Start a blank sketch, or try words like blink, button, ESP32,
              simulator or Rust.
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {shown.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onPick(option)}
                  className="grid gap-1 rounded-card border border-border bg-card px-3 py-2.5 text-left transition-colors hover:border-border-strong hover:bg-hover"
                >
                  <span className="font-semibold text-fg-bright">{option.title}</span>
                  <span className="text-xs leading-snug text-fg-muted">{option.detail}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        {recent.length > 0 && (
          <section className="grid gap-1">
            <h2 className="text-label font-semibold tracking-wider text-fg-muted uppercase">
              Recent
            </h2>
            {recent.map((project) => (
              <button
                key={project.key}
                type="button"
                onClick={project.onOpen}
                className="-mx-2 flex items-baseline gap-2 rounded-ctl px-2 py-1 text-left hover:bg-hover"
              >
                <span className="truncate text-accent-fg">{project.name}</span>
                <span className="shrink-0 text-xs text-fg-muted">{project.detail}</span>
              </button>
            ))}
          </section>
        )}

        {status && <div className="text-xs text-fg-muted">{status}</div>}
      </main>
    </div>
  );
}
