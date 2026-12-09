import type { KernelHandle } from "unkernel/web";
import { describe, expect, it, vi } from "vite-plus/test";
import { cacheCargoCrate, CARGO_CRATE_CACHE_NAME, type LockedCrate } from "./cargo-crate-cache.ts";

const SAMPLE_CRATE: LockedCrate = {
  name: "cortex-m",
  version: "0.7.7",
  checksum: "a".repeat(64),
};

function createMemoryCacheStorage() {
  const buckets = new Map<string, Map<string, Response>>();
  const storage = {
    open: vi.fn(async (name: string) => {
      let bucket = buckets.get(name);
      if (!bucket) {
        bucket = new Map();
        buckets.set(name, bucket);
      }
      return {
        match: vi.fn(async (key: string) => bucket!.get(key)?.clone()),
        put: vi.fn(async (key: string, response: Response) => {
          bucket!.set(key, response.clone());
        }),
        delete: vi.fn(async (key: string) => bucket!.delete(key)),
      } as unknown as Cache;
    }),
  } as unknown as CacheStorage;
  return { storage, buckets };
}

describe("cacheCargoCrate", () => {
  it("downloads on cache miss, installs into VM, and populates Cache API", async () => {
    const payload = new Uint8Array([1, 2, 3, 4]);
    const fetchImpl = vi.fn(async () => new Response(payload, { status: 200 }));
    const vm = {
      exec: vi.fn(async () => ({ stdout: "", stderr: "", exitCode: 0, signal: null })),
    } as unknown as KernelHandle;
    const { storage, buckets } = createMemoryCacheStorage();
    const sources: string[] = [];

    await cacheCargoCrate(vm, SAMPLE_CRATE, "/var/cache/embed-ide/rp2040-rust/cargo-home/vendor", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      cacheStorage: storage,
      onSource: (source) => sources.push(source),
    });

    expect(sources).toEqual(["network"]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(vm.exec).toHaveBeenCalledTimes(1);
    expect(storage.open).toHaveBeenCalledWith(CARGO_CRATE_CACHE_NAME);
    const cached = buckets
      .get(CARGO_CRATE_CACHE_NAME)
      ?.get("https://static.crates.io/crates/cortex-m/cortex-m-0.7.7.crate");
    expect(cached).toBeDefined();
    expect(new Uint8Array(await cached!.arrayBuffer())).toEqual(payload);
  });

  it("restores from Cache API on hit without hitting the network", async () => {
    const payload = new Uint8Array([9, 8, 7]);
    const fetchImpl = vi.fn(async () => new Response(payload, { status: 200 }));
    const vm = {
      exec: vi.fn(async () => ({ stdout: "", stderr: "", exitCode: 0, signal: null })),
    } as unknown as KernelHandle;
    const { storage } = createMemoryCacheStorage();
    const cache = await storage.open(CARGO_CRATE_CACHE_NAME);
    await cache.put(
      "https://static.crates.io/crates/cortex-m/cortex-m-0.7.7.crate",
      new Response(payload, { status: 200 }),
    );
    const sources: string[] = [];

    await cacheCargoCrate(vm, SAMPLE_CRATE, "/var/cache/embed-ide/rp2040-rust/cargo-home/vendor", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      cacheStorage: storage,
      onSource: (source) => sources.push(source),
    });

    expect(sources).toEqual(["cache"]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(vm.exec).toHaveBeenCalledTimes(1);
    expect(vm.exec).toHaveBeenCalledWith(
      "/opt/toolchains/bin/python3",
      expect.any(Array),
      expect.objectContaining({ input: payload }),
    );
  });

  it("evicts a corrupted Cache API entry on checksum mismatch and re-downloads", async () => {
    const badPayload = new Uint8Array([0, 0]);
    const goodPayload = new Uint8Array([4, 5, 6]);
    const fetchImpl = vi.fn(async () => new Response(goodPayload, { status: 200 }));
    const vm = {
      exec: vi
        .fn()
        .mockResolvedValueOnce({
          stdout: "",
          stderr: "RuntimeError: checksum mismatch: expected aaa, got bbb",
          exitCode: 1,
          signal: null,
        })
        .mockResolvedValueOnce({ stdout: "", stderr: "", exitCode: 0, signal: null }),
    } as unknown as KernelHandle;
    const { storage, buckets } = createMemoryCacheStorage();
    const cache = await storage.open(CARGO_CRATE_CACHE_NAME);
    const url = "https://static.crates.io/crates/cortex-m/cortex-m-0.7.7.crate";
    await cache.put(url, new Response(badPayload, { status: 200 }));
    const sources: string[] = [];

    await cacheCargoCrate(vm, SAMPLE_CRATE, "/var/cache/embed-ide/rp2040-rust/cargo-home/vendor", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      cacheStorage: storage,
      onSource: (source) => sources.push(source),
    });

    expect(sources).toEqual(["cache", "network"]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(vm.exec).toHaveBeenCalledTimes(2);
    const updated = buckets.get(CARGO_CRATE_CACHE_NAME)?.get(url);
    expect(new Uint8Array(await updated!.arrayBuffer())).toEqual(goodPayload);
  });
});
