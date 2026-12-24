/**
 * Small optional image with files that are slow to make in the VM, built by
 * scripts/build-cache-image.ts. Builds work without it, only slower.
 *
 * It only fits the toolchain images it was made with: when one of those
 * changes, build it again under a new name.
 */
export const BUILD_CACHE_ASSET = "/toolchains/build-cache-v1.erofs";
export const BUILD_CACHE_LABEL = "embedcache";
export const BUILD_CACHE_DIR = "/opt/build-cache";
/** Cargo target directory with the RP2040 starter's crates compiled. */
export const RUST_TARGET_CACHE_DIR = `${BUILD_CACHE_DIR}/rp2040-rust/target`;

/** Folder with a board's `core/` and `pch/`. Board options (4th FQBN part) don't matter here. */
export function boardCacheDir(fqbn: string): string {
  return `${BUILD_CACHE_DIR}/${fqbn.split(":", 3).join("_")}`;
}
