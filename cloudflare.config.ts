import { defineConfig } from "@cloudflare/config";

export default defineConfig(({ mode }) => {
  const staging = mode === "staging";
  return {
    worker: {
      name: staging ? "embed-ide-staging" : "embed-ide",
      compatibilityDate: "2026-09-17",
      workersDev: true,
      domains: [staging ? "embed-ide-staging.bernoussama.com" : "embed-ide.bernoussama.com"],
      assets: {
        notFoundHandling: "single-page-application",
      },
    },
  };
});
