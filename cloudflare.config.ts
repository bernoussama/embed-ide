import { defineConfig } from "@cloudflare/config";

export default defineConfig({
  worker: {
    name: "embed-ide",
    compatibilityDate: "2026-09-17",
    workersDev: true,
    domains: ["embed-ide.bernoussama.com"],
    assets: {
      notFoundHandling: "single-page-application",
    },
  },
});
