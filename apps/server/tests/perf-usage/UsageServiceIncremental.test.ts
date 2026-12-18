import { describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as UsageService from "../../src/services/UsageService.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const claudeLine = (id: string, output: number, timestamp: string): string =>
  JSON.stringify({
    type: "assistant",
    timestamp,
    sessionId: "service-sess",
    message: {
      id,
      model: "claude-sonnet-5-5",
      usage: { input_tokens: 100, output_tokens: output },
    },
  });

describe("UsageService incremental checkpoints", () => {
  test("stores checkpoints and updates results after appended duplicates and file replacement", async () => {
    const root = temp.make("scuttle-usage-service-");
    const dbPath = NodePath.join(root, "state.sqlite");
    const claudeDir = NodePath.join(root, "claude");
    NodeFS.mkdirSync(claudeDir, { recursive: true });
    const file = NodePath.join(claudeDir, "live.jsonl");
    NodeFS.writeFileSync(file, `${claudeLine("m1", 10, "2026-11-27T09:00:00.000Z")}\n`);
    const fixedNowMs = Date.parse("2026-11-27T12:00:00.000Z");

    const configLayer = ServerConfig.layer({ dbPath });
    const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
    const usageLayer = UsageService.layer({
      now: () => fixedNowMs,
      sources: {
        claudeDirs: [claudeDir],
        codexDirs: [],
        openCodeDbPath: null,
        antigravityDirs: [],
        disableNative: true,
      },
    }).pipe(Layer.provide(sqliteLayer));
    const testLayer = Layer.mergeAll(configLayer, sqliteLayer, usageLayer);

    const readReport = (refresh: boolean) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const usage = yield* UsageService.UsageService;
          return yield* usage.getReport({ range: "7d", provider: "all", refresh });
        }).pipe(Effect.provide(testLayer)),
      );

    const first = await readReport(false);
    expect(first.totals.inputTokens).toBe(100);
    expect(first.totals.outputTokens).toBe(10);

    const checkpointRows = await Effect.runPromise(
      Effect.gen(function* () {
        const sqlite = yield* Sqlite.SqliteDatabase;
        return sqlite.db
          .query<{ readonly n: number }, []>("SELECT COUNT(*) AS n FROM usage_scan_checkpoints")
          .get();
      }).pipe(Effect.provide(testLayer)),
    );
    expect(checkpointRows?.n).toBe(1);

    NodeFS.appendFileSync(
      file,
      `${claudeLine("m1", 50, "2026-11-27T09:00:01.000Z")}\n${claudeLine("m2", 20, "2026-11-27T10:00:00.000Z")}\n`,
    );
    const appended = await readReport(true);
    expect(appended.totals.inputTokens).toBe(200);
    expect(appended.totals.outputTokens).toBe(70);
    expect(appended.sessions).toBe(1);

    NodeFS.writeFileSync(file, `${claudeLine("m3", 5, "2026-11-27T11:00:00.000Z")}\n`);
    const replaced = await readReport(true);
    expect(replaced.totals.inputTokens).toBe(100);
    expect(replaced.totals.outputTokens).toBe(5);
    expect(replaced.sessions).toBe(1);
  });
});
