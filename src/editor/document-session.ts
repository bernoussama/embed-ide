import type { EditableWorkspace } from "../fs/workspace.ts";

export interface EditorTab {
  path: string;
  name: string;
  content: string;
  savedContent: string;
  externalConflict: boolean;
}

export class DocumentConflict extends Error {
  readonly path: string;
  constructor(path: string) {
    super("Resolve the changes on disk in " + path + " before saving.");
    this.path = path;
  }
}

type Files = Pick<EditableWorkspace, "readFileText" | "writeFileText">;

// Each mounted workspace has its own session. Edits are synchronous. Disk reads
// and writes share a queue so a watcher never observes a half-acknowledged save.
export class DocumentSession {
  #tabs: readonly EditorTab[] = [];
  #listeners = new Set<() => void>();
  #pending = Promise.resolve();
  readonly #files: Files;
  readonly #current: () => boolean;
  constructor(files: Files, current = () => true) {
    this.#files = files;
    this.#current = current;
  }
  #checkCurrent() {
    if (!this.#current())
      throw new Error("The workspace changed. Try again in the current project.");
  }
  get tabs() {
    return this.#tabs;
  }
  snapshot = () => this.#tabs;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  #set(tabs: readonly EditorTab[]) {
    this.#tabs = tabs;
    for (const listener of this.#listeners) listener();
  }
  #queue<T>(work: () => Promise<T>) {
    const result = this.#pending.then(() => {
      this.#checkCurrent();
      return work();
    });
    this.#pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  #find(path: string) {
    return this.#tabs.find((t) => t.path === path);
  }
  #patch(path: string, patch: Partial<EditorTab>) {
    this.#set(this.#tabs.map((t) => (t.path === path ? { ...t, ...patch } : t)));
  }
  open(path: string, content: string) {
    if (!this.#find(path))
      this.#set([
        ...this.#tabs,
        {
          path,
          name: path.split("/").pop() || path,
          content,
          savedContent: content,
          externalConflict: false,
        },
      ]);
  }
  close(path: string) {
    this.#set(this.#tabs.filter((t) => t.path !== path));
  }
  edit(path: string, content: string) {
    this.#patch(path, { content });
  }

  read(path: string) {
    return this.#queue(() => this.#files.readFileText(path));
  }
  refresh(paths?: string[]) {
    return this.#queue(async () => {
      await Promise.all(
        this.#tabs.map(async (tab) => {
          if (paths && !paths.includes("/") && !paths.includes(tab.path)) return;
          const disk = await this.#files.readFileText(tab.path).catch(() => null);
          const current = this.#find(tab.path);
          if (!current || disk === null) return;
          if (disk === current.savedContent) {
            if (current.externalConflict) this.#patch(tab.path, { externalConflict: false });
            return;
          }
          if (current.content === current.savedContent || current.content === disk)
            this.#patch(tab.path, { content: disk, savedContent: disk, externalConflict: false });
          else this.#patch(tab.path, { externalConflict: true });
        }),
      );
    });
  }
  // A replacement must not silently discard an open editor's unsaved text.
  replace(path: string, text: string) {
    return this.#queue(async () => {
      const tab = this.#find(path);
      if (tab) {
        if (tab.externalConflict || tab.content !== tab.savedContent)
          throw new Error("Save or resolve edits in " + path + " first.");
        if ((await this.#files.readFileText(path)) !== tab.savedContent) this.#conflict(path);
      }
      return this.#writeUpdate(path, tab, text);
    });
  }
  update(path: string, transform: (content: string) => string) {
    return this.#queue(async () => {
      const disk = await this.#files.readFileText(path);
      const tab = this.#find(path);
      const dirty = tab && tab.content !== tab.savedContent;
      if (tab && (tab.externalConflict || (dirty && disk !== tab.savedContent)))
        this.#conflict(path);
      return this.#writeUpdate(path, tab, transform(dirty ? tab.content : disk));
    });
  }
  async #writeUpdate(path: string, tab: EditorTab | undefined, text: string) {
    this.#checkCurrent();
    await this.#files.writeFileText(path, text);
    this.#checkCurrent();
    const current = this.#find(path);
    if (current)
      this.#patch(path, {
        savedContent: text,
        externalConflict: false,
        ...(current === tab ? { content: text } : {}),
      });
    return text;
  }

  resolve(path: string, action: "reload" | "keep") {
    return this.#queue(async () => {
      const before = this.#find(path);
      if (!before) return;
      const disk = await this.#files.readFileText(path);
      if (this.#find(path) !== before)
        throw new Error("The document changed. Resolve the conflict again.");
      this.#patch(path, {
        savedContent: disk,
        externalConflict: false,
        ...(action === "reload" ? { content: disk } : {}),
      });
    });
  }
  #conflict(path: string): never {
    this.#patch(path, { externalConflict: true });
    throw new DocumentConflict(path);
  }
  save(path?: string) {
    return this.#queue(async () => {
      const selected = this.#tabs.filter((t) => path === undefined || t.path === path);
      const conflict = selected.find((t) => t.externalConflict);
      if (conflict) throw new DocumentConflict(conflict.path);
      const dirty = selected.filter((t) => t.content !== t.savedContent);
      for (const tab of dirty) {
        const disk = await this.#files.readFileText(tab.path);
        if (disk !== tab.savedContent && disk !== tab.content) this.#conflict(tab.path);
      }
      for (const tab of dirty) {
        this.#checkCurrent();
        await this.#files.writeFileText(tab.path, tab.content);
        this.#checkCurrent();
        this.#patch(tab.path, { savedContent: tab.content, externalConflict: false });
      }
      return dirty.map((t) => t.path);
    });
  }
}
