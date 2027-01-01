import { spawn } from "node:child_process";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export class KeepAwakeService extends Context.Service<
  KeepAwakeService,
  {
    readonly acquire: (threadId: string) => Effect.Effect<void>;
    readonly release: (threadId: string) => Effect.Effect<void>;
    readonly isActive: (threadId: string) => Effect.Effect<boolean>;
    readonly listActive: () => Effect.Effect<ReadonlyArray<string>>;
  }
>()("scuttle/server/KeepAwakeService") {}

type Spawner = (command: string, args: readonly string[]) => (() => void) | null;

const spawnInhibitor: Spawner = (command, args) => {
  const binary = Bun.which(command);
  if (!binary) return null;
  const child = spawn(binary, args, { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
  const stop = () => {
    // systemd-inhibit starts sleep as a separate child.
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        /* Already exited. */
      }
    }
  };
  process.once("exit", stop);
  child.once("close", () => process.off("exit", stop));
  return stop;
};

export const makeLayer = (
  start: Spawner = spawnInhibitor,
  platform: NodeJS.Platform = process.platform,
) =>
  Layer.effect(
    KeepAwakeService,
    Effect.gen(function* () {
      const active = new Set<string>();
      let stop: (() => void) | null = null;
      const shutdown = () => {
        stop?.();
        stop = null;
        active.clear();
      };
      yield* Effect.addFinalizer(() => Effect.sync(shutdown));
      return KeepAwakeService.of({
        acquire: Effect.fn("KeepAwakeService.acquire")((id: string) =>
          Effect.sync(() => {
            if (active.has(id)) return;
            active.add(id);
            if (active.size !== 1) return;
            try {
              if (platform === "darwin")
                stop = start("caffeinate", ["-i", "-w", String(process.pid)]);
              if (platform === "linux")
                stop = start("systemd-inhibit", [
                  "--what=idle:sleep",
                  "--who=Scuttle",
                  "--why=Active threads",
                  "sleep",
                  "infinity",
                ]);
            } catch {
              /* Sleep prevention is best effort. */
            }
          }),
        ),
        release: Effect.fn("KeepAwakeService.release")((id: string) =>
          Effect.sync(() => {
            if (active.delete(id) && active.size === 0) shutdown();
          }),
        ),
        isActive: (id) => Effect.sync(() => active.has(id)),
        listActive: () => Effect.sync(() => [...active]),
      });
    }),
  );

export const layer = makeLayer();
export const acquire = (threadId: string) => KeepAwakeService.use((s) => s.acquire(threadId));
export const release = (threadId: string) => KeepAwakeService.use((s) => s.release(threadId));
export const isActive = (threadId: string) => KeepAwakeService.use((s) => s.isActive(threadId));
export const listActive = () => KeepAwakeService.use((s) => s.listActive());
