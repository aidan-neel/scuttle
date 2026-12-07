import * as NodeFS from "node:fs";
import * as Effect from "effect/Effect";

export const makeScratchFolder = (path: string): Effect.Effect<void, string> =>
  Effect.try({
    try: () => {
      NodeFS.mkdirSync(path, { recursive: true });
    },
    catch: (error) =>
      `Could not create the folder for threads without a project at ${path}: ${String(error)}`,
  });
