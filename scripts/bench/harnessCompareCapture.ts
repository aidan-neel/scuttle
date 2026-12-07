import { isRecord, type JsonRecord } from "../e2e/json.ts";

const UPSTREAM = "https://api.anthropic.com";

/** Sizes and hashes of one Messages API request. Prompt text is never kept. */
export interface CapturedRequest {
  readonly model: string;
  readonly systemBytes: number;
  readonly toolsBytes: number;
  readonly toolCount: number;
  readonly systemHash: string;
  readonly toolsHash: string;
  readonly messageHashes: ReadonlyArray<string>;
  /** Mid-conversation `system` messages the harness injects, such as tool-availability notices. */
  readonly injectedSystemBytes: number;
  /** Billed tokens from the response, filled in once its stream ends; null until then or on error. */
  readonly usage: RequestUsage | null;
}

export interface RequestUsage {
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
}

export interface AnthropicCapture {
  readonly url: string;
  readonly requests: ReadonlyArray<CapturedRequest>;
  /** Resolves once every response seen so far has been metered. */
  readonly settled: () => Promise<void>;
  readonly stop: () => void;
}

const stripCacheControl = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stripCacheControl);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== "cache_control")
      .map(([key, inner]) => [key, stripCacheControl(inner)]),
  );
};

const hashOf = (value: unknown): string => Bun.hash(JSON.stringify(value ?? null)).toString(16);

const bytesOf = (value: unknown): number =>
  value === undefined ? 0 : Buffer.byteLength(JSON.stringify(value));

const summarize = (raw: unknown): CapturedRequest | null => {
  if (raw === null || typeof raw !== "object") return null;
  const body = stripCacheControl(raw) as Record<string, unknown>;
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const tools = Array.isArray(body.tools) ? body.tools : [];
  const injected = messages.filter(
    (message) =>
      message !== null &&
      typeof message === "object" &&
      "role" in message &&
      message.role === "system",
  );

  return {
    model: typeof body.model === "string" ? body.model : "unknown",
    systemBytes: bytesOf(body.system),
    toolsBytes: bytesOf(body.tools),
    toolCount: tools.length,
    systemHash: hashOf(body.system),
    toolsHash: hashOf(body.tools),
    messageHashes: messages.map(hashOf),
    injectedSystemBytes: bytesOf(injected),
    usage: null,
  };
};

const count = (record: JsonRecord, key: string) => {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
};

/** Folds one response's `usage` objects; streamed `message_delta` totals supersede `message_start`. */
const foldUsage = (usages: ReadonlyArray<JsonRecord>): RequestUsage | null =>
  usages.reduce<RequestUsage | null>(
    (folded, usage) => ({
      inputTokens: count(usage, "input_tokens") ?? folded?.inputTokens ?? 0,
      cacheReadTokens: count(usage, "cache_read_input_tokens") ?? folded?.cacheReadTokens ?? 0,
      cacheCreationTokens:
        count(usage, "cache_creation_input_tokens") ?? folded?.cacheCreationTokens ?? 0,
      outputTokens: count(usage, "output_tokens") ?? folded?.outputTokens ?? 0,
    }),
    null,
  );

const usageObjects = (body: string): ReadonlyArray<JsonRecord> => {
  const payloads = body.trimStart().startsWith("{")
    ? [body]
    : body
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim());
  return payloads.flatMap((payload) => {
    try {
      const event: unknown = JSON.parse(payload);
      if (!isRecord(event)) return [];
      const message = isRecord(event.message) ? event.message : {};
      return [message.usage, event.usage].filter(isRecord);
    } catch {
      return [];
    }
  });
};

/**
 * A pass-through proxy for `ANTHROPIC_BASE_URL` that records what each request sends, so a run
 * can show which prefix bytes changed between turns. It adds one local hop to every call.
 */
/** Billed tokens of one Messages API response body, streamed (SSE) or plain JSON. */
export const responseUsage = (body: string): RequestUsage | null => foldUsage(usageObjects(body));

export const startAnthropicCapture = (): AnthropicCapture => {
  const requests: CapturedRequest[] = [];
  const pending = new Set<Promise<void>>();
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 255,
    async fetch(req) {
      const url = new URL(req.url);
      const body = await req.arrayBuffer();
      let index = -1;
      if (url.pathname.endsWith("/v1/messages")) {
        try {
          const summary = summarize(JSON.parse(new TextDecoder().decode(body)));
          if (summary) index = requests.push(summary) - 1;
        } catch {
          // Non-JSON bodies still pass through; they just are not measured.
        }
      }
      const headers = new Headers(req.headers);
      headers.delete("host");
      headers.delete("accept-encoding");
      const upstream = await fetch(`${UPSTREAM}${url.pathname}${url.search}`, {
        method: req.method,
        headers,
        ...(body.byteLength > 0 ? { body } : {}),
      });
      const responseHeaders = new Headers(upstream.headers);
      responseHeaders.delete("content-encoding");
      responseHeaders.delete("content-length");
      if (index < 0 || upstream.body === null) {
        return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
      }
      const [toClient, toMeter] = upstream.body.tee();
      pending.add(
        new Response(toMeter)
          .text()
          .then((text) => {
            const request = requests[index];
            if (request) requests[index] = { ...request, usage: responseUsage(text) };
          })
          .catch(() => undefined),
      );
      return new Response(toClient, { status: upstream.status, headers: responseHeaders });
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    requests,
    settled: async () => {
      await Promise.all(pending);
      pending.clear();
    },
    stop: () => server.stop(true),
  };
};

export interface TurnPrefixStats {
  readonly requests: number;
  readonly systemBytes: number;
  readonly toolsBytes: number;
  readonly toolCount: number;
  /** System prompt and tool schemas match the session's first request byte for byte. */
  readonly prefixStable: boolean;
  /** Messages the first request of this turn shares, in order, with the last one of the turn before. */
  readonly historyKept: number;
  readonly historyBefore: number;
  readonly injectedSystemBytes: number;
}

export const turnPrefixStats = (
  all: ReadonlyArray<CapturedRequest>,
  from: number,
  to: number,
  model: string,
  sessionStart: number,
  previousTurnEnd: number,
): TurnPrefixStats | null => {
  // Side calls (titles, quota probes) carry no tools; only the agent loop does.
  const isMain = (request: CapturedRequest) => request.model === model && request.toolCount > 0;
  const turn = all.slice(from, to).filter(isMain);
  const first = turn[0];
  const sessionFirst = all.slice(sessionStart).find(isMain);
  if (first === undefined || sessionFirst === undefined) return null;
  const previous = all.slice(sessionStart, previousTurnEnd).filter(isMain).at(-1);
  const before = previous?.messageHashes ?? [];
  let kept = 0;
  while (kept < before.length && before[kept] === first.messageHashes[kept]) kept += 1;

  return {
    requests: turn.length,
    systemBytes: first.systemBytes,
    toolsBytes: first.toolsBytes,
    toolCount: first.toolCount,
    prefixStable: turn.every(
      (request) =>
        request.systemHash === sessionFirst.systemHash &&
        request.toolsHash === sessionFirst.toolsHash,
    ),
    historyKept: kept,
    historyBefore: before.length,
    injectedSystemBytes: Math.max(...turn.map((request) => request.injectedSystemBytes)),
  };
};
