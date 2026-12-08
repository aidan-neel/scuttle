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

export const HIGHLIGHT_JOB_TIMEOUT_MS = 5_000;

interface PendingJob {
  readonly request: HighlightRequest;
  readonly settle: Settle;
}

/**
 * Highlights in a worker. The worker answers jobs in order, so when it answers nothing for
 * `timeoutMs` the oldest open job has wedged it (a pathological grammar regex): that job settles
 * as null and stays plain text, the worker is terminated, and a fresh one takes the other open
 * jobs. A worker that fails to load or crashes hands its open jobs and every later one to
 * `fallback`, so code still highlights where module workers are unavailable.
 */
export const createWorkerTransport = (
  spawn: () => HighlightWorker,
  fallback: HighlightTransport,
  { timeoutMs = HIGHLIGHT_JOB_TIMEOUT_MS }: { readonly timeoutMs?: number } = {},
): HighlightTransport => {
  const pending = new Map<number, PendingJob>();
  let worker: HighlightWorker | null = null;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  let nextId = 0;
  let failed = false;

  const rearm = () => {
    if (watchdog !== null) clearTimeout(watchdog);
    watchdog = pending.size === 0 ? null : setTimeout(onStall, timeoutMs);
  };

  const fail = () => {
    failed = true;
    worker?.terminate();
    worker = null;
    for (const [id, job] of pending) {
      pending.delete(id);
      job.settle(fallback.highlight(job.request));
    }
    rearm();
  };

  const start = (): HighlightWorker | null => {
    let next: HighlightWorker;
    try {
      next = spawn();
    } catch {
      return null;
    }

    next.onmessage = ({ data }) => {
      const job = pending.get(data.id);
      if (next !== worker || job === undefined) return;

      pending.delete(data.id);
      job.settle(data.lines);
      rearm();
    };
    next.onerror = (event) => {
      event.preventDefault();
      if (next === worker) fail();
    };
    return next;
  };

  const post = (id: number, request: HighlightRequest) => {
    worker ??= start();
    if (worker === null) fail();
    else worker.postMessage({ id, request });
  };

  function onStall() {
    watchdog = null;
    const oldest = pending.entries().next();
    if (oldest.done) return;

    const [wedgedId, wedged] = oldest.value;
    pending.delete(wedgedId);
    wedged.settle(null);
    worker?.terminate();
    worker = null;
    for (const [id, job] of pending) post(id, job.request);
    rearm();
  }

  const highlight = (request: HighlightRequest) => {
    if (failed) return fallback.highlight(request);

    return new Promise<HighlightedLines | null>((settle) => {
      const id = nextId++;
      pending.set(id, { request, settle });
      if (pending.size === 1) rearm();
      post(id, request);
    });
  };

  return { highlight };
};

export const createDefaultTransport = (): HighlightTransport => {
  const inline = createInlineTransport();
  if (typeof Worker !== "function") return inline;

  const spawn = () =>
    new Worker(new URL("./codeHighlight.worker.ts", import.meta.url), {
      type: "module",
      name: "code-highlight",
    });
  return createWorkerTransport(spawn, inline);
};
