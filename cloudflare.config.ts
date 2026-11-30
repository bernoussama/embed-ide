import { bindings, defineConfig } from "@cloudflare/config";

export default defineConfig({
  worker: {
    name: "embed-ide",
    entrypoint: "./worker/index.ts",
    compatibilityDate: "2026-09-17",
    workersDev: true,
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: true,
    },
    env: {
      ASSETS: bindings.assets(),
      IMAGES: bindings.r2({ name: "embed-ide-images" }),
    },
  },
});
