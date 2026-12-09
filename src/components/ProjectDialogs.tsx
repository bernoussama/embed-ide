import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { downloadFile } from "../fs/imported-files.ts";
import { PLATFORMIO_PROJECT_PRESETS, type ProjectKind } from "../fs/new-project.ts";
import { BOARD_PRESETS } from "../toolchain/arduino-cli.ts";
import { RP2040_ZERO_BOARD } from "../toolchain/rp2040-rust.ts";
import {
  searchArduinoLibraries,
  searchPlatformIOLibraries,
  type LibrarySearchResult,
} from "../toolchain/library-manager.ts";
import { parseLibDepSpec } from "../toolchain/platformio-libdeps.ts";
import { Button, IconButton, Select, TextInput } from "../ui/primitives.tsx";
import { CloseIcon, SearchIcon } from "./icons.tsx";

function ProjectDialog({
  title,
  subtitle,
  onClose,
  busy,
  wide,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  busy: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector("input")?.focus();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      className={`m-auto max-h-[calc(100%-2rem)] w-[calc(100%-2rem)] overflow-hidden rounded-card border border-border-strong bg-raised text-fg shadow-popover backdrop:bg-black/60 ${wide ? "max-w-2xl" : "max-w-md"}`}
    >
      <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <h2 id={titleId} className="text-base font-semibold text-fg-bright">
            {title}
          </h2>
          {subtitle && (
            <p className="mt-1 truncate text-xs text-fg-muted" title={subtitle}>
              {subtitle}
            </p>
          )}
        </div>
        <IconButton label="Close dialog" disabled={busy} onClick={onClose}>
          <CloseIcon size={16} />
        </IconButton>
      </div>
      {children}
    </dialog>
  );
}

export function SaveUf2Dialog({
  firmware,
  onClose,
  onSaved,
}: {
  firmware: { filename: string; blob: Blob };
  onClose: () => void;
  onSaved?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canPick = typeof window.showSaveFilePicker === "function";

  async function save() {
    if (!window.showSaveFilePicker) return;
    setBusy(true);
    setError(null);
    let handle: FileSystemFileHandle;
    try {
      handle = await window.showSaveFilePicker({
        id: "uf2-firmware",
        suggestedName: firmware.filename,
        types: [{ description: "UF2 firmware", accept: { "application/octet-stream": [".uf2"] } }],
      });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setError(
          "Could not open the save dialog. Download the UF2 file and copy it to RPI-RP2 instead.",
        );
      }
      setBusy(false);
      return;
    }

    let writable: FileSystemWritableFileStream | undefined;
    try {
      writable = await handle.createWritable();
      await writable.write(firmware.blob);
      await writable.close();
    } catch {
      await writable?.abort().catch(() => undefined);
      setError(
        "Could not finish saving the UF2 file. The board may have rebooted or disconnected. Check the board, or download the file and copy it to RPI-RP2.",
      );
      setBusy(false);
      return;
    }
    onSaved?.();
    onClose();
  }

  return (
    <ProjectDialog title="Save UF2 firmware" onClose={onClose} busy={busy}>
      <div className="grid gap-4 p-5 text-ui">
        <p>
          Hold <strong>BOOT</strong> while plugging in the board.
          {canPick && (
            <>
              {" "}
              Select <strong>RPI-RP2</strong> in the save dialog.
            </>
          )}
        </p>
        <p className="break-all font-mono text-fg-muted">{firmware.filename}</p>
        <p className="text-fg-muted">
          {canPick
            ? "For a manual copy, download the UF2 and move it to RPI-RP2."
            : "Download the UF2 and copy it to RPI-RP2."}
        </p>
        {error && (
          <p role="alert" className="text-err">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
          <Button
            variant={canPick ? "secondary" : "primary"}
            disabled={busy}
            onClick={() => downloadFile(firmware.filename, firmware.blob)}
          >
            Download UF2
          </Button>
          {canPick && (
            <Button variant="primary" disabled={busy} onClick={save}>
              {busy ? "Saving…" : "Choose save location"}
            </Button>
          )}
        </div>
      </div>
    </ProjectDialog>
  );
}

export function NewProjectDialog({
  onClose,
  onCreate,
  canSelectFolder,
}: {
  onClose: () => void;
  onCreate: (project: { name: string; fqbn: string; kind: ProjectKind }) => Promise<void>;
  canSelectFolder: boolean;
}) {
  const [name, setName] = useState("");
  const [fqbn, setFqbn] = useState<string>(BOARD_PRESETS[0]!.fqbn);
  const [kind, setKind] = useState<ProjectKind>("arduino");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const boards =
    kind === "rust"
      ? [RP2040_ZERO_BOARD]
      : kind === "platformio"
        ? PLATFORMIO_PROJECT_PRESETS
        : BOARD_PRESETS;
  const selectedBoard = boards.find((board) => board.fqbn === fqbn) ?? boards[0]!;

  return (
    <ProjectDialog title="New project" onClose={onClose} busy={busy}>
      <form
        className="grid gap-4 p-5"
        onSubmit={async (event) => {
          event.preventDefault();
          setError(null);
          setBusy(true);
          try {
            await onCreate({ name: name.trim(), fqbn: selectedBoard.fqbn, kind });
            onClose();
          } catch (err) {
            if (!(err instanceof DOMException && err.name === "AbortError")) {
              setError(err instanceof Error ? err.message : String(err));
            }
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="grid gap-1.5 text-ui">
          Project name
          <TextInput
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Motor controller"
            required
            maxLength={63}
            disabled={busy}
          />
        </label>
        <label className="grid gap-1.5 text-ui">
          Project type
          <Select
            value={kind}
            onChange={(event) => setKind(event.target.value as ProjectKind)}
            disabled={busy}
          >
            <option value="arduino">Arduino sketch</option>
            <option value="platformio">PlatformIO</option>
            <option value="rust">Rust</option>
          </Select>
        </label>
        <label className="grid gap-1.5 text-ui">
          Board
          <Select
            value={selectedBoard.fqbn}
            onChange={(event) => setFqbn(event.target.value)}
            disabled={busy}
          >
            {boards.map((board) => (
              <option key={board.fqbn} value={board.fqbn}>
                {board.name}
              </option>
            ))}
          </Select>
        </label>
        {error && (
          <p role="alert" className="text-ui text-err">
            {error}
          </p>
        )}
        {!canSelectFolder && (
          <p className="text-ui text-fg-muted">
            Creating a project folder requires a browser with folder access, such as desktop Chrome
            or Edge.
          </p>
        )}
        <div className="flex justify-end border-t border-border pt-4">
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !name.trim() || !canSelectFolder}
          >
            {busy ? "Creating…" : "Choose parent folder"}
          </Button>
        </div>
      </form>
    </ProjectDialog>
  );
}

export function LibraryManagerDialog({
  projectLabel,
  kind,
  environment,
  dependencies,
  installed,
  initialQuery,
  unavailableReason,
  onClose,
  onAdd,
}: {
  projectLabel: string;
  kind: Exclude<ProjectKind, "rust">;
  environment?: string;
  dependencies: readonly string[];
  installed: readonly string[];
  initialQuery: string;
  unavailableReason?: string;
  onClose: () => void;
  onAdd: (library: LibrarySearchResult, version: string) => Promise<string>;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<LibrarySearchResult[]>([]);
  const [versions, setVersions] = useState<Record<string, string>>({});
  const [searching, setSearching] = useState(Boolean(initialQuery.trim()));
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [adding, setAdding] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const isPlatformIO = kind === "platformio";

  useEffect(() => {
    const term = query.trim();
    setSearchError(null);
    setResults([]);
    if (!term) {
      setSearching(false);
      return;
    }
    setSearching(true);
    const abort = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const search = isPlatformIO ? searchPlatformIOLibraries : searchArduinoLibraries;
        const found = await search(term, { signal: abort.signal });
        if (!abort.signal.aborted) setResults(found);
      } catch (error) {
        if (!abort.signal.aborted)
          setSearchError(error instanceof Error ? error.message : String(error));
      } finally {
        if (!abort.signal.aborted) setSearching(false);
      }
    }, 230);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [isPlatformIO, query, searchAttempt]);

  const projectLibraries = isPlatformIO ? dependencies : installed;
  const librariesLabel = isPlatformIO ? "Declared libraries" : "Installed libraries";
  const declaredLibraries = dependencies.map(parseLibDepSpec);
  const projectType = isPlatformIO
    ? environment
      ? `PlatformIO [env:${environment}]`
      : "PlatformIO"
    : "Arduino";

  return (
    <ProjectDialog
      title="Library Manager"
      subtitle={`${projectLabel} · ${projectType}`}
      onClose={onClose}
      busy={adding !== null}
      wide
    >
      <div className="relative m-5 mb-3">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute left-2.5 top-2 text-fg-dim"
        />
        <TextInput
          aria-label="Search libraries"
          type="search"
          value={query}
          maxLength={100}
          onChange={(event) => setQuery(event.target.value)}
          className="pl-8"
          placeholder={
            isPlatformIO ? "Search the PlatformIO Registry" : "Search the Arduino library index"
          }
        />
      </div>
      {unavailableReason && <p className="px-5 pb-2 text-ui text-warn">{unavailableReason}</p>}
      {feedback && (
        <p
          role={feedback.error ? "alert" : "status"}
          className={`break-words px-5 pb-2 text-ui ${feedback.error ? "text-err" : "text-ok"}`}
        >
          {feedback.text}
        </p>
      )}
      <div className="max-h-[min(57vh,33rem)] min-h-24 overflow-y-auto px-5 pb-5">
        {projectLibraries.length > 0 && (
          <section
            aria-label={librariesLabel}
            className="mb-4 rounded-ctl border border-border bg-card p-3"
          >
            <h3 className="text-xs font-semibold text-fg">{librariesLabel}</h3>
            <ul className="mt-1.5 max-h-28 space-y-1 overflow-y-auto break-all font-mono text-xs text-fg-muted">
              {projectLibraries.map((dependency, index) => (
                <li key={`${dependency}-${index}`}>{dependency}</li>
              ))}
            </ul>
          </section>
        )}
        {searching && (
          <p role="status" className="py-3 text-ui text-fg-muted">
            Searching libraries…
          </p>
        )}
        {searchError && (
          <div className="flex items-start justify-between gap-3 py-3 text-ui">
            <p role="alert" className="text-err">
              {searchError}
            </p>
            <Button
              variant="ghost"
              className="h-6 shrink-0"
              onClick={() => setSearchAttempt((attempt) => attempt + 1)}
            >
              Retry search
            </Button>
          </div>
        )}
        {!searching && !searchError && results.length === 0 && (
          <p className="py-3 text-ui text-fg-muted">
            {query.trim()
              ? "No matching libraries."
              : "Search by library name, for example AccelStepper."}
          </p>
        )}
        <ul className="divide-y divide-border">
          {results.map((library) => {
            const key = `${library.owner ?? ""}/${library.name}`;
            const version = versions[key] ?? library.latestVersion;
            const declared = declaredLibraries.find(
              (dependency) =>
                dependency.kind === "registry" &&
                dependency.name.toLowerCase() === library.name.toLowerCase() &&
                (!dependency.owner ||
                  dependency.owner.toLowerCase() === library.owner?.toLowerCase()),
            );
            const alreadyAdded =
              declared?.kind === "registry" && declared.versionConstraint === version;
            const slug = library.name.toLowerCase().replace(/[^a-z0-9._-]+/g, "_");
            const installedArduino =
              !isPlatformIO &&
              installed.some(
                (name) => name.toLowerCase().replace(/-\d+(?:\.\d+)+(?:-.*)?$/, "") === slug,
              );
            return (
              <li key={key} className="flex flex-wrap items-start justify-between gap-3 py-3.5">
                <div className="min-w-0 flex-1 basis-48">
                  <h3 className="break-words text-ui font-semibold text-fg-bright">
                    {library.name}
                  </h3>
                  {library.owner && <p className="mt-0.5 text-xs text-fg-muted">{library.owner}</p>}
                  {library.description && (
                    <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-fg">
                      {library.description}
                    </p>
                  )}
                  {library.availability === "unavailable" && (
                    <p className="mt-1 text-xs text-warn">Unavailable in the Embed IDE toolchain</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Select
                    aria-label={`Version for ${library.name}`}
                    value={version}
                    onChange={(event) =>
                      setVersions((prev) => ({ ...prev, [key]: event.target.value }))
                    }
                    disabled={adding !== null || library.versions.length === 0}
                    className="h-7 w-auto min-w-20"
                  >
                    {library.versions.map((option) => (
                      <option value={option} key={option}>
                        {option}
                      </option>
                    ))}
                  </Select>
                  <Button
                    variant="primary"
                    disabled={Boolean(
                      unavailableReason ||
                      adding ||
                      alreadyAdded ||
                      installedArduino ||
                      !version ||
                      library.availability !== "available",
                    )}
                    onClick={async () => {
                      setAdding(key);
                      setFeedback(null);
                      try {
                        setFeedback({ text: await onAdd(library, version) });
                      } catch (error) {
                        setFeedback({
                          text: error instanceof Error ? error.message : String(error),
                          error: true,
                        });
                      } finally {
                        setAdding(null);
                      }
                    }}
                  >
                    {adding === key
                      ? "Adding…"
                      : installedArduino
                        ? "Installed"
                        : alreadyAdded
                          ? "Added"
                          : declared
                            ? "Update"
                            : "Add to project"}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </ProjectDialog>
  );
}
