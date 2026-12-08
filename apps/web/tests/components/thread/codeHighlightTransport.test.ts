import { describe, expect, mock, test } from "bun:test";
import type {
  HighlightedLines,
  HighlightJobMessage,
  HighlightResultMessage,
  HighlightTransport,
} from "@/components/thread/codeHighlightProtocol.ts";
import {
  createWorkerTransport,
  type HighlightWorker,
} from "@/components/thread/codeHighlightTransport.ts";

const fakeWorker = () => {
  const posted: HighlightJobMessage[] = [];
  const terminate = mock(() => {});
  const worker: HighlightWorker = {
    onmessage: null,
    onerror: null,
    postMessage: (message) => posted.push(message),
    terminate,
  };
  const reply = (data: HighlightResultMessage) =>
    worker.onmessage?.(new MessageEvent("message", { data }));
  const crash = () => worker.onerror?.(new ErrorEvent("error", { message: "failed to load" }));
  return { worker, posted, reply, crash, terminate };
};

const lines = (text: string): HighlightedLines => [[{ content: text, color: "#abc" }]];

const fallbackOf = () => {
  const highlight = mock(async () => lines("inline"));
  const fallback: HighlightTransport = { highlight };
  return { fallback, highlight };
};

const request = (code: string) => ({ code, lang: "typescript", mode: "dark" }) as const;

describe("createWorkerTransport", () => {
  test("posts each job with its own id and resolves replies by id in any order", async () => {
    const { worker, posted, reply } = fakeWorker();
    const transport = createWorkerTransport(() => worker, fallbackOf().fallback);
    const first = transport.highlight(request("a"));
    const second = transport.highlight(request("b"));

    expect(posted.map((job) => job.request.code)).toEqual(["a", "b"]);
    expect(posted[0]?.id).not.toBe(posted[1]?.id);
    reply({ id: posted[1]?.id ?? -1, lines: lines("b") });
    reply({ id: posted[0]?.id ?? -1, lines: lines("a") });
    expect(await first).toEqual(lines("a"));
    expect(await second).toEqual(lines("b"));
  });

  test("ignores replies for unknown or already answered ids", async () => {
    const { worker, posted, reply } = fakeWorker();
    const transport = createWorkerTransport(() => worker, fallbackOf().fallback);
    const job = transport.highlight(request("a"));
    const id = posted[0]?.id ?? -1;

    reply({ id: id + 99, lines: lines("stray") });
    reply({ id, lines: lines("a") });
    reply({ id, lines: lines("late duplicate") });
    expect(await job).toEqual(lines("a"));
  });

  test("hands open and later jobs to the fallback when the worker fails", async () => {
    const { worker, posted, crash, terminate } = fakeWorker();
    const { fallback, highlight } = fallbackOf();
    const transport = createWorkerTransport(() => worker, fallback);
    const open = transport.highlight(request("a"));

    crash();
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(await open).toEqual(lines("inline"));
    expect(await transport.highlight(request("b"))).toEqual(lines("inline"));
    expect(posted).toHaveLength(1);
    expect(highlight).toHaveBeenCalledTimes(2);
  });

  test("settles a job the worker never answers as plain text, then respawns for the rest", async () => {
    const spawned = [fakeWorker(), fakeWorker()];
    const spawn = mock(() => spawned[spawn.mock.calls.length - 1]?.worker ?? fakeWorker().worker);
    const [wedged, fresh] = spawned;
    const transport = createWorkerTransport(spawn, fallbackOf().fallback, { timeoutMs: 20 });
    const stuck = transport.highlight(request("pathological"));
    const waiting = transport.highlight(request("b"));

    expect(await stuck).toBeNull();
    expect(wedged?.terminate).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(fresh?.posted.map((job) => job.request.code)).toEqual(["b"]);

    wedged?.reply({ id: wedged.posted[1]?.id ?? -1, lines: lines("stale") });
    fresh?.reply({ id: fresh.posted[0]?.id ?? -1, lines: lines("b") });
    expect(await waiting).toEqual(lines("b"));

    const next = transport.highlight(request("c"));
    fresh?.reply({ id: fresh.posted[1]?.id ?? -1, lines: lines("c") });
    expect(await next).toEqual(lines("c"));
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  test("keeps a worker that answers each job before the deadline", async () => {
    const { worker, posted, reply, terminate } = fakeWorker();
    const transport = createWorkerTransport(() => worker, fallbackOf().fallback, {
      timeoutMs: 30,
    });
    for (const code of ["a", "b", "c"]) {
      const job = transport.highlight(request(code));
      await Bun.sleep(15);
      reply({ id: posted.at(-1)?.id ?? -1, lines: lines(code) });
      expect(await job).toEqual(lines(code));
    }

    await Bun.sleep(40);
    expect(terminate).not.toHaveBeenCalled();
  });

  test("falls back inline when the worker cannot be constructed", async () => {
    const { fallback, highlight } = fallbackOf();
    const transport = createWorkerTransport(() => {
      throw new Error("module workers unsupported");
    }, fallback);

    expect(await transport.highlight(request("a"))).toEqual(lines("inline"));
    expect(highlight).toHaveBeenCalledTimes(1);
  });
});
