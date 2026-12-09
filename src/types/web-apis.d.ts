export type FileSystemPermissionMode = "read" | "readwrite";

export interface FileSystemHandlePermissionDescriptor {
  mode?: FileSystemPermissionMode;
}

export type PermissionStateResult = "granted" | "denied" | "prompt";

export interface DirectoryPickerOptions {
  id?: string;
  mode?: FileSystemPermissionMode;
  startIn?:
    | "desktop"
    | "documents"
    | "downloads"
    | "music"
    | "pictures"
    | "videos"
    | FileSystemHandle;
}

export interface SaveFilePickerOptions {
  id?: string;
  suggestedName?: string;
  types?: { description?: string; accept: Record<string, string[]> }[];
}

export interface FileSystemObserverRecord {
  readonly root: FileSystemDirectoryHandle;
  readonly changedHandle: FileSystemHandle | null;
  readonly relativePathComponents: string[];
  readonly type: "appeared" | "disappeared" | "modified" | "moved" | "unknown" | "errored";
  readonly relativePathMovedFrom?: string[];
}

export type FileSystemObserverCallback = (
  records: FileSystemObserverRecord[],
  observer: FileSystemObserverInstance,
) => void;

export interface FileSystemObserverInstance {
  observe(handle: FileSystemDirectoryHandle, options?: { recursive?: boolean }): Promise<void>;
  unobserve(handle: FileSystemHandle): void;
  disconnect(): void;
}

export interface FileSystemObserverConstructor {
  new (callback: FileSystemObserverCallback): FileSystemObserverInstance;
}

declare global {
  interface FileSystemHandle {
    queryPermission?(
      descriptor?: FileSystemHandlePermissionDescriptor,
    ): Promise<PermissionStateResult>;
    requestPermission?(
      descriptor?: FileSystemHandlePermissionDescriptor,
    ): Promise<PermissionStateResult>;
  }

  interface FileSystemDirectoryHandle {
    entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
    keys(): AsyncIterableIterator<string>;
    values(): AsyncIterableIterator<FileSystemHandle>;
    [Symbol.asyncIterator](): AsyncIterableIterator<[string, FileSystemHandle]>;
  }

  interface Window {
    showOpenFilePicker?: () => Promise<FileSystemFileHandle[]>;
    showSaveFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;
    showDirectoryPicker?: (options?: DirectoryPickerOptions) => Promise<FileSystemDirectoryHandle>;
    FileSystemObserver?: FileSystemObserverConstructor;
  }
}

export {};
