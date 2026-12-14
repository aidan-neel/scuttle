import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const WORKER_URL_MODULE = fileURLToPath(
  new URL("../src/components/thread/codeHighlightWorkerUrl.ts", import.meta.url),
);
const WORKER_ENTRY = fileURLToPath(
  new URL("../src/components/thread/codeHighlight.worker.ts", import.meta.url),
);

/** Emits the highlight worker in the main bundle so Shiki and its grammars are built once. */
export const sharedWorkerPlugin = (): Plugin => ({
  name: "scuttle-shared-highlight-worker",
  apply: "build",
  load(id) {
    if (id !== WORKER_URL_MODULE) return null;
    const ref = this.emitFile({
      type: "chunk",
      id: WORKER_ENTRY,
      name: "codeHighlight.worker",
    });
    return `export const codeHighlightWorkerUrl = () => import.meta.ROLLUP_FILE_URL_${ref};`;
  },
});
