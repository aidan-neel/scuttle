import { isRecord, type JsonRecord } from "./json.ts";

export interface EventStream {
  readonly events: ReadonlyArray<JsonRecord>;
  readonly waitFor: (
    predicate: (event: JsonRecord) => boolean,
    timeoutMs?: number,
  ) => Promise<JsonRecord>;
  readonly close: () => void;
}

export const connectEvents = async (
  serverUrl: string,
  headers: Readonly<Record<string, string>>,
): Promise<EventStream> => {
  // Playwright's DOM types hide the headers option Bun adds, so the constructor is called untyped.
  const ws: WebSocket = Reflect.construct(WebSocket, [
    `${serverUrl.replace(/^http/, "ws")}/ws`,
    { headers },
  ]);
  const events: JsonRecord[] = [];
  const waiters = new Set<{
    match: (e: JsonRecord) => boolean;
    resolve: (e: JsonRecord) => void;
  }>();
  ws.addEventListener("message", (message) => {
    if (typeof message.data !== "string") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(message.data);
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;
    events.push(parsed);
    for (const waiter of waiters) {
      if (waiter.match(parsed)) {
        waiters.delete(waiter);
        waiter.resolve(parsed);
      }
    }
  });
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("Event WebSocket failed")), { once: true });
  });
  return {
    events,
    waitFor: (match, timeoutMs = 30_000) => {
      const existing = events.find(match);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const waiter = { match, resolve };
        waiters.add(waiter);
        setTimeout(() => {
          if (!waiters.delete(waiter)) return;
          reject(new Error(`Timed out after ${timeoutMs}ms waiting for WebSocket event`));
        }, timeoutMs);
      });
    },
    close: () => ws.close(),
  };
};
