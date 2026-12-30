import { describe, expect, mock, test } from "bun:test";
import { createHighlightClient } from "@/components/thread/codeHighlightClient.ts";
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

  test("replays no dispatched job after a stall, so a later wedged job cannot wedge the fresh worker", async () => {
    const wedged = fakeWorker();
    const fresh = fakeWorker();
    const spawn = mock(() => (spawn.mock.calls.length === 1 ? wedged.worker : fresh.worker));
    const transport = createWorkerTransport(spawn, fallbackOf().fallback, { timeoutMs: 20 });
    const sent: Array<Promise<HighlightedLines | null>> = [];
    const client = createHighlightClient({
      maxInFlight: 2,
      createTransport: () => ({
        highlight: (input) => {
          const job = transport.highlight(input);
          sent.push(job);
          return job;
        },
      }),
    });
    const delivered: HighlightedLines[] = [];
    for (const code of ["healthy", "pathological", "queued"]) {
      client.request(request(code), (result) => delivered.push(result));
    }

    expect(wedged.posted.map((job) => job.request.code)).toEqual(["healthy", "pathological"]);
    expect(await Promise.all(sent.slice(0, 2))).toEqual([null, null]);
    expect(wedged.terminate).toHaveBeenCalledTimes(1);
    expect(fresh.posted.map((job) => job.request.code)).toEqual(["queued"]);

    wedged.reply({ id: wedged.posted[0]?.id ?? -1, lines: lines("stale") });
    fresh.reply({ id: fresh.posted[0]?.id ?? -1, lines: lines("queued") });
    expect(await sent[2]).toEqual(lines("queued"));
    expect(delivered).toEqual([lines("queued")]);

    await Bun.sleep(40);
    expect(fresh.terminate).not.toHaveBeenCalled();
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

  test("stops an idle worker and starts a fresh one for the next job", async () => {
    const workers = [fakeWorker(), fakeWorker()];
    let spawned = 0;
    const transport = createWorkerTransport(
      () => workers[spawned++]!.worker,
      fallbackOf().fallback,
      { idleMs: 20 },
    );
    const first = transport.highlight(request("a"));
    await Bun.sleep(40);
    expect(workers[0]!.terminate).not.toHaveBeenCalled();
    workers[0]!.reply({ id: workers[0]!.posted[0]?.id ?? -1, lines: lines("a") });
    expect(await first).toEqual(lines("a"));
    await Bun.sleep(40);
    expect(workers[0]!.terminate).toHaveBeenCalledTimes(1);

    const second = transport.highlight(request("b"));
    workers[1]!.reply({ id: workers[1]!.posted[0]?.id ?? -1, lines: lines("b") });
    expect(await second).toEqual(lines("b"));
    expect(spawned).toBe(2);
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
