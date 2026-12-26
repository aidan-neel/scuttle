import * as Effect from "effect/Effect";
import type { ThreadHost } from "../../src/services/environment/remote/threadHost.ts";

const unused = () => Effect.die("unused");

export const unusedThreadHost: ThreadHost = {
  exportThread: unused,
  releaseThread: unused,
  importThread: unused,
  completeImport: unused,
  abortImport: unused,
};
