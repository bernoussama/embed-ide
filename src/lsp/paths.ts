export const CLANGD_ROOT = "/var/cache/embed-ide/clangd";
export const CLANGD_BIN = `${CLANGD_ROOT}/usr/bin/clangd-19`;
export const CLANGD_LIB_DIR = `${CLANGD_ROOT}/usr/lib/aarch64-linux-gnu`;
export const CLANGD_ASSET_PATH = "/tools/clangd-19-arm64.tar.gz";

/** clangd without the background index, tidy, or preamble disk cache. */
export const CLANGD_ARGS = [
  "--background-index=0",
  "--clang-tidy=0",
  "--header-insertion=never",
  "--pch-storage=memory",
  "-j=1",
  "--limit-results=40",
  "--log=error",
  "--query-driver=/opt/toolchains/arduino15/packages/**/*g++",
] as const;

export function lspLanguageId(path: string): string {
  return path.toLowerCase().endsWith(".c") ? "c" : "cpp";
}

export function workspacePathToUri(path: string): string {
  const guest =
    path.startsWith("/workspace/") || path === "/workspace"
      ? path
      : `/workspace${path.startsWith("/") ? path : `/${path}`}`;
  return `file://${guest}`;
}

export function uriToPath(uri: string): string | null {
  if (!uri.startsWith("file://")) return null;
  let path = uri.slice("file://".length);
  try {
    path = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (!path.startsWith("/")) return null;
  if (path.startsWith("/workspace/")) return path.slice("/workspace".length);
  if (path === "/workspace") return "/";
  return path;
}

export function clangdConfigYaml(includeDirs: readonly string[], compiler: string | null): string {
  const flags = [
    "-std=gnu++17",
    "-Wno-unknown-warning-option",
    ...includeDirs.map((dir) => `-I${dir}`),
  ];
  const lines = ["CompileFlags:", "  Add:"];
  for (const flag of flags) lines.push(`    - ${yamlString(flag)}`);
  if (compiler) {
    lines.push(`  Compiler: ${yamlString(compiler)}`);
  }
  lines.push("Index:", "  Background: Skip");
  return `${lines.join("\n")}\n`;
}

function yamlString(value: string): string {
  if (/^[A-Za-z0-9_./:+~=-]+$/.test(value)) return value;
  return `'${value.replaceAll("'", "''")}'`;
}

export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
