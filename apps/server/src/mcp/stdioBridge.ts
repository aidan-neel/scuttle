interface StdioBridgeOptions {
  readonly endpoint: string;
  readonly authorization?: string;
  readonly extraHeaders?: Readonly<Record<string, string>>;
  readonly input: AsyncIterable<string | Uint8Array>;
  readonly output: { write(chunk: string): unknown };
  readonly fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  readonly drainTimeoutMs?: number;
}

const EOF_DRAIN_TIMEOUT_MS = 30_000;
const SESSION_CLOSE_TIMEOUT_MS = 2_000;

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const getProp = (value: unknown, key: string): unknown =>
  isObject(value) ? Reflect.get(value, key) : undefined;

const parseSsePayloads = (text: string): ReadonlyArray<unknown> => {
  const payloads: Array<unknown> = [];
  let dataLines: Array<string> = [];
  const flush = () => {
    if (dataLines.length === 0) return;
    const raw = dataLines.join("\n").trim();
    dataLines = [];
    if (raw.length === 0 || raw === "[DONE]") return;
    try {
      payloads.push(JSON.parse(raw));
    } catch {
      // Ignore malformed SSE keepalive frames.
    }
  };
  for (const line of text.split(/\r?\n/)) {
    if (line.length === 0) flush();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  flush();
  return payloads;
};

const parseJsonPayloads = (text: string): ReadonlyArray<unknown> => {
  const parsed: unknown = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [parsed];
};

interface ResponseBody {
  readonly text: string;
  readonly contentType: string;
}

const readResponseBody = async (response: Response): Promise<ResponseBody | null> => {
  if (response.status === 202 || response.status === 204) return null;
  const text = (await response.text()).trim();
  if (text.length === 0) return null;
  return { text, contentType: (response.headers.get("content-type") ?? "").toLowerCase() };
};

const isSingleLineJsonObject = (body: ResponseBody): boolean =>
  !body.contentType.includes("text/event-stream") &&
  body.text.startsWith("{") &&
  body.text.endsWith("}") &&
  !body.text.includes("\n") &&
  !body.text.includes("\r");

const isSingleLineJsonBody = (text: string): boolean =>
  text.startsWith("{") && text.endsWith("}") && !text.includes("\n") && !text.includes("\r");

export const runStdioBridge = async (options: StdioBridgeOptions): Promise<void> => {
  const fetchImpl = options.fetchImpl ?? fetch;
  let sessionId: string | null = null;
  let protocolVersion: string | null = null;
  let sessionBarrier: Promise<void> = Promise.resolve();
  const pending = new Set<Promise<void>>();
  const abandon = new AbortController();
  const baseHeaders: Record<string, string> = {
    accept: "application/json, text/event-stream",
    ...options.extraHeaders,
    ...(options.authorization ? { authorization: options.authorization } : {}),
  };

  const writeMessage = (payload: unknown): void => {
    options.output.write(`${JSON.stringify(payload)}\n`);
  };

  const buildHeaders = (includeContentType: boolean): Record<string, string> => {
    const headers = { ...baseHeaders };
    if (includeContentType) headers["content-type"] = "application/json";
    if (sessionId !== null) headers["mcp-session-id"] = sessionId;
    if (protocolVersion !== null) headers["mcp-protocol-version"] = protocolVersion;
    return headers;
  };

  // A request id is only needed to report a bridge failure, which is rare, so parse it on demand.
  const lazyRequestId = (line: string): (() => unknown) => {
    let resolved = false;
    let id: unknown;
    return () => {
      if (resolved) return id;
      resolved = true;
      try {
        id = getProp(JSON.parse(line), "id");
      } catch {
        id = undefined;
      }
      return id;
    };
  };

  const forwardLine = async (line: string, requestId: () => unknown): Promise<void> => {
    try {
      const response = await fetchImpl(options.endpoint, {
        method: "POST",
        headers: buildHeaders(true),
        body: line,
        signal: abandon.signal,
      });
      sessionId = response.headers.get("mcp-session-id") ?? sessionId;
      if (!response.ok) {
        const text = (await response.text().catch(() => "")).trim();
        if (isSingleLineJsonBody(text)) {
          // The server answered with its own JSON-RPC error, including a parse error it owns.
          options.output.write(`${text}\n`);
          return;
        }
        const id = requestId();
        if (id !== undefined) {
          writeMessage({
            jsonrpc: "2.0",
            id: id ?? null,
            error: { code: -32603, message: `Scuttle MCP HTTP ${response.status}.` },
          });
        }
        return;
      }
      const body = await readResponseBody(response);
      if (body === null) return;
      if (protocolVersion !== null && isSingleLineJsonObject(body)) {
        options.output.write(`${body.text}\n`);
        return;
      }
      const payloads = body.contentType.includes("text/event-stream")
        ? parseSsePayloads(body.text)
        : parseJsonPayloads(body.text);
      for (const entry of payloads) {
        const version = getProp(getProp(entry, "result"), "protocolVersion");
        if (typeof version === "string" && version.length > 0) protocolVersion = version;
        writeMessage(entry);
      }
    } catch (error) {
      const id = requestId();
      if (id !== undefined) {
        const msg = error instanceof Error ? error.message : String(error);
        writeMessage({
          jsonrpc: "2.0",
          id: id ?? null,
          error: { code: -32603, message: `Scuttle MCP bridge error: ${msg}` },
        });
      }
    }
  };

  const track = (task: Promise<void>): void => {
    const wrapped = task.finally(() => pending.delete(wrapped));
    pending.add(wrapped);
  };

  const dispatchLine = (rawLine: string): void => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.trim().length === 0) return;
    if (sessionId !== null && protocolVersion !== null) {
      // The session is up, so the server owns parse errors: a malformed body gets its -32700 back.
      track(sessionBarrier.then(() => forwardLine(line, lazyRequestId(line))));
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      writeMessage({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    if (!isObject(parsed)) return;
    const messageId = getProp(parsed, "id");
    const method = getProp(parsed, "method");
    if (method === "initialize" || method === "notifications/initialized") {
      const next = sessionBarrier.then(() => forwardLine(line, () => messageId));
      sessionBarrier = next;
      track(next);
      return;
    }
    track(sessionBarrier.then(() => forwardLine(line, () => messageId)));
  };

  // Split strictly on \n so raw U+2028/U+2029 inside JSON strings stay intact.
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of options.input) {
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    let start = 0;
    for (let idx = buffer.indexOf("\n"); idx !== -1; idx = buffer.indexOf("\n", start)) {
      dispatchLine(buffer.slice(start, idx));
      start = idx + 1;
    }
    buffer = buffer.slice(start);
  }
  buffer += decoder.decode();
  if (buffer.trim().length > 0) dispatchLine(buffer);

  // The client is gone once stdin ends, so a wedged server must not keep this process alive.
  let drainTimer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled(pending),
    new Promise<void>((resolve) => {
      drainTimer = setTimeout(resolve, options.drainTimeoutMs ?? EOF_DRAIN_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(drainTimer);
  abandon.abort();
  await fetchImpl(options.endpoint, {
    method: "DELETE",
    headers: buildHeaders(false),
    signal: AbortSignal.timeout(SESSION_CLOSE_TIMEOUT_MS),
  })
    .then((res) => res.text().catch(() => ""))
    .catch(() => {});
};

export const MCP_STDIO_BRIDGE_COMMAND = "mcp-stdio-bridge";

export const runStdioBridgeFromEnv = async (
  env: Readonly<Record<string, string | undefined>>,
): Promise<number> => {
  const endpoint = env.SCUTTLE_MCP_ENDPOINT;
  const authorization = env.SCUTTLE_MCP_AUTHORIZATION;
  let extraHeaders: Record<string, string> | undefined;
  const rawHeaders = env.SCUTTLE_MCP_HEADERS_JSON;
  if (rawHeaders) {
    try {
      const parsed: unknown = JSON.parse(rawHeaders);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        extraHeaders = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === "string") extraHeaders[k] = v;
        }
      }
    } catch {}
  }
  if (!endpoint) {
    process.stderr.write("SCUTTLE_MCP_ENDPOINT is required.\n");
    return 2;
  }
  await runStdioBridge({
    endpoint,
    ...(authorization ? { authorization } : {}),
    ...(extraHeaders !== undefined ? { extraHeaders } : {}),
    input: process.stdin,
    output: process.stdout,
  });
  return 0;
};

if (import.meta.main) {
  process.exitCode = await runStdioBridgeFromEnv(process.env);
}
