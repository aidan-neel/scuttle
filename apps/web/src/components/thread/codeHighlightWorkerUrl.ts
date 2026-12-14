export const codeHighlightWorkerUrl = (): string =>
  new URL("./codeHighlight.worker.ts", import.meta.url).href;
