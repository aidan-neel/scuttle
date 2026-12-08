import { createLruCache } from "@/lib/lruCache.ts";
import {
  type HighlightedLines,
  highlightKey,
  type HighlightRequest,
  type HighlightTransport,
} from "./codeHighlightProtocol.ts";

type Listener = (lines: HighlightedLines) => void;

interface Job {
  readonly key: string;
  readonly request: HighlightRequest;
  readonly listeners: Set<Listener>;
}

export interface HighlightClient {
  /** Cached lines for the request, without any work. */
  readonly peek: (request: HighlightRequest) => HighlightedLines | undefined;
  /** Delivers the request's lines once, and returns a cancel that drops the job if nobody else waits. */
  readonly request: (request: HighlightRequest, onLines: Listener) => () => void;
}

interface HighlightClientOptions {
  readonly createTransport: () => HighlightTransport;
  readonly capacity?: number;
  readonly maxCachedChars?: number;
  readonly maxInFlight?: number;
}

const noop = () => {};

/**
 * Shares one highlight per distinct code, language and theme. Jobs wait in a queue that keeps at
 * most `maxInFlight` with the transport, so a block that unmounts or scrolls away before its turn
 * costs nothing. A job already sent still lands in the cache for the next visit.
 */
export const createHighlightClient = ({
  createTransport,
  capacity = 1024,
  maxCachedChars = 2_000_000,
  maxInFlight = 2,
}: HighlightClientOptions): HighlightClient => {
  const cache = createLruCache<string, HighlightedLines>(capacity, {
    maxWeight: maxCachedChars,
    weigh: (key) => key.length,
  });
  const queued = new Map<string, Job>();
  const running = new Map<string, Job>();
  let transport: HighlightTransport | null = null;

  const finish = (job: Job, lines: HighlightedLines | null) => {
    running.delete(job.key);
    if (lines !== null) {
      cache.set(job.key, lines);
      for (const listener of job.listeners) listener(lines);
    }

    pump();
  };

  const pump = () => {
    while (running.size < maxInFlight) {
      const next = queued.values().next();
      if (next.done) return;

      const job = next.value;
      queued.delete(job.key);
      running.set(job.key, job);
      transport ??= createTransport();
      transport.highlight(job.request).then(
        (lines) => finish(job, lines),
        () => finish(job, null),
      );
    }
  };

  const request = (input: HighlightRequest, onLines: Listener) => {
    const key = highlightKey(input);
    const cached = cache.get(key);
    if (cached !== undefined) {
      onLines(cached);
      return noop;
    }

    const job = running.get(key) ??
      queued.get(key) ?? { key, request: input, listeners: new Set() };
    if (!running.has(key)) queued.set(key, job);
    job.listeners.add(onLines);
    pump();

    return () => {
      job.listeners.delete(onLines);
      if (job.listeners.size === 0 && queued.get(key) === job) queued.delete(key);
    };
  };

  return { peek: (input) => cache.get(highlightKey(input)), request };
};
