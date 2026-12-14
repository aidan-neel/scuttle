import { fileURLToPath } from "node:url";
import { normalizePath, type Plugin } from "vite";

const WORKER_URL_MODULE = normalizePath(
  fileURLToPath(new URL("../src/components/thread/codeHighlightWorkerUrl.ts", import.meta.url)),
);
const WORKER_ENTRY = fileURLToPath(
  new URL("../src/components/thread/codeHighlight.worker.ts", import.meta.url),
);

interface ChunkEmitter {
  emitFile(chunk: { type: "chunk"; id: string; name: string }): string;
}

/** Emit the worker in the main build so Shiki and its grammars are bundled once. */
export const sharedWorkerPlugin = () =>
  ({
    name: "scuttle-shared-highlight-worker",
    apply: "build",
    load(this: ChunkEmitter, id: string) {
      if (id !== WORKER_URL_MODULE) return null;

      const ref = this.emitFile({
        type: "chunk",
        id: WORKER_ENTRY,
        name: "codeHighlight.worker",
      });
      return `export const codeHighlightWorkerUrl = () => import.meta.ROLLUP_FILE_URL_${ref};`;
    },
  }) satisfies Plugin;
