import { useEffect, useState } from "react";
import { findPrebuiltExample, type PrebuiltQuery } from "./prebuilt.ts";

export interface PrebuiltProgram {
  example: string;
  /** Name of the file a build would give. */
  name: string;
  text: string;
}

const loaders = import.meta.glob<string>("./prebuilt/*.hex", { query: "?raw", import: "default" });

/** The program for the open example while it is unedited, else null. */
export function usePrebuiltExample({
  workspace,
  paths,
  tabs,
  sketchDir,
  fqbn,
}: PrebuiltQuery): PrebuiltProgram | null {
  const [program, setProgram] = useState<PrebuiltProgram | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const example = await findPrebuiltExample({ workspace, paths, tabs, sketchDir, fqbn });
      // A failed download leaves the normal build.
      const text = example && (await loaders[`./prebuilt/${example}.hex`]?.().catch(() => null));
      if (cancelled) return;
      // Same example: keep the object, so that typing elsewhere doesn't render again.
      setProgram((current) =>
        example && text
          ? current?.example === example
            ? current
            : { example, name: `${example}.ino.hex`, text }
          : null,
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [workspace, paths, tabs, sketchDir, fqbn]);
  return program;
}
