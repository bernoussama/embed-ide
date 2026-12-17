/** Bytes loaded and total expected for a streaming download; total is 0 when the server hides it. */
export interface DownloadBytesProgress {
  loadedBytes: number;
  totalBytes: number;
}

/** Progress shown while the build tools or a build are starting. */
export interface WaitStatusData {
  label: string;
  /** Real numeric detail, e.g. "4.6 / 13.3 MB" or "4.6 MB downloaded". */
  detail?: string;
  /** 0-100 when the total is known; null when progress is not measurable. */
  percent: number | null;
  /** Elapsed seconds for the current step, e.g. "12s" or "1m 05s". */
  elapsed: string;
}

export function formatByteSize(bytes: number): string {
  const safe = Math.max(0, bytes);
  if (safe >= 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  if (safe >= 1024) return `${Math.round(safe / 1024)} KB`;
  return `${Math.round(safe)} B`;
}

export function formatDownloadProgress(progress: DownloadBytesProgress): string {
  const loaded = formatByteSize(progress.loadedBytes);
  if (progress.totalBytes > 0) {
    return `${loaded} / ${formatByteSize(progress.totalBytes)}`;
  }
  return `${loaded} downloaded`;
}

export function downloadPercent(progress: DownloadBytesProgress): number | null {
  if (!(progress.totalBytes > 0)) return null;
  return Math.min(100, Math.max(0, (progress.loadedBytes / progress.totalBytes) * 100));
}

export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** Builds the display model for a boot/build step without inventing a percentage. */
export function describeWaitStatus(
  label: string,
  elapsedMs: number,
  progress?: DownloadBytesProgress | null,
): WaitStatusData {
  return {
    label,
    ...(progress
      ? {
          detail: formatDownloadProgress(progress),
          percent: downloadPercent(progress),
        }
      : { percent: null }),
    elapsed: formatElapsed(elapsedMs),
  };
}
