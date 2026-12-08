import type {
  HighlightedLines,
  HighlightJobMessage,
  HighlightRequest,
  HighlightResultMessage,
  HighlightTransport,
} from "./codeHighlightProtocol.ts";

export interface HighlightWorker {
  onmessage: ((event: MessageEvent<HighlightResultMessage>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage: (message: HighlightJobMessage) => void;
  terminate: () => void;
}

type Settle = (lines: HighlightedLines | null | Promise<HighlightedLines | null>) => void;

/** Highlights on this thread. Only environments without workers, such as tests, load Shiki here. */
export const createInlineTransport = (): HighlightTransport => ({
  highlight: (request) =>
    import("./codeHighlightEngine.ts").then(({ highlightLines }) => highlightLines(request)),
});

/**
 * Highlights in a worker. A worker that fails to load or crashes hands its open jobs and every
 * later one to `fallback`, so code still highlights where module workers are unavailable.
 */
export const createWorkerTransport = (
  worker: HighlightWorker,
  fallback: HighlightTransport,
): HighlightTransport => {
  const pending = new Map<
    number,
    { readonly request: HighlightRequest; readonly settle: Settle }
  >();
  let nextId = 0;
  let failed = false;

  worker.onmessage = ({ data }) => {
    const job = pending.get(data.id);
    if (job === undefined) return;

    pending.delete(data.id);
    job.settle(data.lines);
  };

  worker.onerror = (event) => {
    event.preventDefault();
    failed = true;
    worker.terminate();
    for (const [id, job] of pending) {
      pending.delete(id);
      job.settle(fallback.highlight(job.request));
    }
  };

  const highlight = (request: HighlightRequest) => {
    if (failed) return fallback.highlight(request);

    return new Promise<HighlightedLines | null>((settle) => {
      const id = nextId++;
      pending.set(id, { request, settle });
      worker.postMessage({ id, request });
    });
  };

  return { highlight };
};

export const createDefaultTransport = (): HighlightTransport => {
  const inline = createInlineTransport();
  if (typeof Worker !== "function") return inline;

  try {
    const worker = new Worker(new URL("./codeHighlight.worker.ts", import.meta.url), {
      type: "module",
      name: "code-highlight",
    });
    return createWorkerTransport(worker, inline);
  } catch {
    return inline;
  }
};
