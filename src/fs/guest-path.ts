import { normalizeWorkspacePath } from "./workspace.ts";

declare const domain: unique symbol;
export type WorkspacePath = string & { readonly [domain]: "workspace" };
export type GuestPath = string & { readonly [domain]: "guest" };

export function workspacePath(path: string): WorkspacePath {
  return normalizeWorkspacePath(path) as WorkspacePath;
}

export function toGuestPath(path: WorkspacePath): GuestPath {
  return (path === "/" ? "/workspace" : `/workspace${path}`) as GuestPath;
}
