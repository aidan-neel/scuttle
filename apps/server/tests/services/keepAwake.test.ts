import { expect, test, mock } from "bun:test";
import * as Effect from "effect/Effect";
import { acquire, release, isActive, listActive, makeLayer } from "../../src/services/keepAwake.ts";

test("threads share one inhibitor until the last release", async () => {
  const stop = mock(() => {});
  const start = mock(() => stop);
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* acquire("one");
      yield* acquire("one");
      yield* acquire("two");
      expect(yield* listActive()).toEqual(["one", "two"]);
      expect(start).toHaveBeenCalledTimes(1);
      expect(start).toHaveBeenCalledWith("systemd-inhibit", [
        "--what=idle:sleep",
        "--who=Scuttle",
        "--why=Active threads",
        "sleep",
        "infinity",
      ]);
      yield* release("one");
      yield* release("one");
      expect(yield* isActive("one")).toBe(false);
      expect(stop).not.toHaveBeenCalled();
      yield* release("two");
      expect(stop).toHaveBeenCalledTimes(1);
    }).pipe(Effect.provide(makeLayer(start, "linux"))),
  );
  expect(stop).toHaveBeenCalledTimes(1);
});

test("shutdown terminates caffeinate with threads still active", async () => {
  const stop = mock(() => {});
  const start = mock(() => stop);
  await Effect.runPromise(acquire("one").pipe(Effect.provide(makeLayer(start, "darwin"))));
  expect(start).toHaveBeenCalledWith("caffeinate", ["-i", "-w", String(process.pid)]);
  expect(stop).toHaveBeenCalledTimes(1);
});

test("missing inhibitor leaves thread tracking intact", async () => {
  const start = mock(() => null);
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* acquire("one");
      yield* acquire("one");
      expect(yield* isActive("one")).toBe(true);
      yield* release("one");
      expect(yield* listActive()).toEqual([]);
    }).pipe(Effect.provide(makeLayer(start, "linux"))),
  );
  expect(start).toHaveBeenCalledTimes(1);
});
