import { describe, expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { codeHighlightWorkerUrl } from "@/components/thread/codeHighlightWorkerUrl.ts";
import { sharedWorkerPlugin } from "../../../vite/sharedWorkerPlugin.ts";

describe("sharedWorkerPlugin", () => {
  test("emits the highlight worker chunk only for codeHighlightWorkerUrl.ts", () => {
    const plugin = sharedWorkerPlugin();
    const emitFile = mock(() => "ref123");
    const load =
      typeof plugin.load === "function"
        ? plugin.load
        : plugin.load !== undefined
          ? plugin.load.handler
          : null;
    expect(load).not.toBeNull();

    const other = load?.call({ emitFile } as never, "/tmp/unrelated.ts");
    expect(other).toBeNull();
    expect(emitFile).not.toHaveBeenCalled();

    const urlModule = fileURLToPath(
      new URL("../../../src/components/thread/codeHighlightWorkerUrl.ts", import.meta.url),
    );
    const workerEntry = fileURLToPath(
      new URL("../../../src/components/thread/codeHighlight.worker.ts", import.meta.url),
    );
    const generated = load?.call({ emitFile } as never, urlModule);
    expect(emitFile).toHaveBeenCalledWith({
      type: "chunk",
      id: workerEntry,
      name: "codeHighlight.worker",
    });
    expect(generated).toBe(
      "export const codeHighlightWorkerUrl = () => import.meta.ROLLUP_FILE_URL_ref123;",
    );
  });

  test("codeHighlightWorkerUrl resolves to codeHighlight.worker.ts outside Vite build", () => {
    expect(codeHighlightWorkerUrl()).toEndWith("/codeHighlight.worker.ts");
  });
});
