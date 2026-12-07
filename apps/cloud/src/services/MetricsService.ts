import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Clock } from "../clock.ts";
import { CloudDatabase, tryDb } from "../db/CloudDatabase.ts";
import { ONLINE_WINDOW_MS } from "../db/environments.ts";
import type { DatabaseError } from "../errors.ts";
import { DURATION_BUCKETS_MS } from "./TelemetryService.ts";

type Labels = Readonly<Record<string, string>>;

interface Sample {
  readonly name: string;
  readonly labels: Labels;
  readonly value: number;
}

interface Family {
  readonly name: string;
  readonly help: string;
  readonly type: "counter" | "gauge" | "histogram";
  readonly samples: ReadonlyArray<Sample>;
}

const escapeLabel = (value: string): string =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");

const formatSample = ({ name, labels, value }: Sample): string => {
  const pairs = Object.entries(labels).map(([key, label]) => `${key}="${escapeLabel(label)}"`);
  const labelText = pairs.length === 0 ? "" : `{${pairs.join(",")}}`;

  return `${name}${labelText} ${Number.isFinite(value) ? value : 0}`;
};

/** Renders metric families in the Prometheus text exposition format, version 0.0.4. */
export const renderPrometheus = (families: ReadonlyArray<Family>): string =>
  families
    .map((family) =>
      [
        `# HELP ${family.name} ${family.help}`,
        `# TYPE ${family.name} ${family.type}`,
        ...family.samples.map(formatSample),
      ].join("\n"),
    )
    .join("\n")
    .concat("\n");

interface TurnRow {
  readonly provider: string;
  readonly model: string;
  readonly turns: number;
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_read_tokens: number;
  readonly cache_write_tokens: number;
  readonly cost_usd: number;
  readonly duration_sum_ms: number;
}

interface BucketRow {
  readonly provider: string;
  readonly model: string;
  readonly bucket: number;
  readonly count: number;
}

interface AppStartRow {
  readonly os_platform: string;
  readonly is_desktop: number;
  readonly app_version: string;
  readonly count: number;
}

const TOKEN_DIRECTIONS = [
  ["input", "input_tokens"],
  ["output", "output_tokens"],
  ["cache_read", "cache_read_tokens"],
  ["cache_write", "cache_write_tokens"],
] as const;

const INSTALL_WINDOWS = [
  ["24h", 24 * 60 * 60_000],
  ["7d", 7 * 24 * 60 * 60_000],
  ["30d", 30 * 24 * 60 * 60_000],
] as const;

const histogramSamples = (turns: ReadonlyArray<TurnRow>, buckets: ReadonlyArray<BucketRow>) =>
  turns.flatMap((turn) => {
    const series = { provider: turn.provider, model: turn.model };
    const counts = DURATION_BUCKETS_MS.map(() => 0).concat(0);
    for (const row of buckets) {
      if (row.provider === turn.provider && row.model === turn.model)
        counts[row.bucket] = row.count;
    }
    const bounds = [...DURATION_BUCKETS_MS.map(String), "+Inf"];
    let cumulative = 0;
    const bucketSamples = bounds.map((le, index) => {
      cumulative += counts[index] ?? 0;

      return {
        name: "scuttle_turn_duration_ms_bucket",
        labels: { ...series, le },
        value: cumulative,
      };
    });

    return [
      ...bucketSamples,
      { name: "scuttle_turn_duration_ms_sum", labels: series, value: turn.duration_sum_ms },
      { name: "scuttle_turn_duration_ms_count", labels: series, value: turn.turns },
    ];
  });

export class MetricsService extends Context.Service<
  MetricsService,
  {
    readonly recordRequest: (route: string, status: number) => Effect.Effect<void>;
    readonly render: () => Effect.Effect<string, DatabaseError>;
  }
>()("scuttle/cloud/MetricsService") {}

export const layer = Layer.effect(
  MetricsService,
  Effect.gen(function* () {
    const { db } = yield* CloudDatabase;
    const clock = yield* Clock;
    const requests = new Map<string, { route: string; status: string; count: number }>();

    const recordRequest = (route: string, status: number) =>
      Effect.sync(() => {
        const key = `${route} ${status}`;
        const entry = requests.get(key) ?? { route, status: String(status), count: 0 };
        entry.count += 1;
        requests.set(key, entry);
      });

    const count = (sql: string, ...params: Array<number>): number =>
      db.query<{ n: number }, Array<number>>(sql).get(...params)?.n ?? 0;

    const collect = (): ReadonlyArray<Family> => {
      const now = clock.now();
      const turns = db
        .query<TurnRow, []>("SELECT * FROM telemetry_turns ORDER BY provider, model")
        .all();
      const buckets = db.query<BucketRow, []>("SELECT * FROM telemetry_turn_buckets").all();
      const appStarts = db
        .query<AppStartRow, []>(
          "SELECT * FROM telemetry_app_starts ORDER BY os_platform, app_version",
        )
        .all();
      const environments = count("SELECT COUNT(*) AS n FROM environments");
      const online = count(
        "SELECT COUNT(*) AS n FROM environments WHERE last_seen_at > ?",
        now - ONLINE_WINDOW_MS,
      );
      const series = (turn: TurnRow) => ({ provider: turn.provider, model: turn.model });

      return [
        {
          name: "scuttle_turns_total",
          help: "Completed agent turns reported by anonymous telemetry.",
          type: "counter",
          samples: turns.map((turn) => ({
            name: "scuttle_turns_total",
            labels: series(turn),
            value: turn.turns,
          })),
        },
        {
          name: "scuttle_tokens_total",
          help: "Tokens used by completed turns, by direction.",
          type: "counter",
          samples: turns.flatMap((turn) =>
            TOKEN_DIRECTIONS.map(([direction, column]) => ({
              name: "scuttle_tokens_total",
              labels: { ...series(turn), direction },
              value: turn[column],
            })),
          ),
        },
        {
          name: "scuttle_turn_duration_ms",
          help: "Duration of completed turns in milliseconds.",
          type: "histogram",
          samples: histogramSamples(turns, buckets),
        },
        {
          name: "scuttle_cost_usd_total",
          help: "Estimated cost of completed turns in US dollars.",
          type: "counter",
          samples: turns.map((turn) => ({
            name: "scuttle_cost_usd_total",
            labels: series(turn),
            value: turn.cost_usd,
          })),
        },
        {
          name: "scuttle_active_installs",
          help: "Installs that sent telemetry within the window.",
          type: "gauge",
          samples: INSTALL_WINDOWS.map(([window, ms]) => ({
            name: "scuttle_active_installs",
            labels: { window },
            value: count(
              "SELECT COUNT(*) AS n FROM telemetry_installs WHERE last_seen_at >= ?",
              now - ms,
            ),
          })),
        },
        {
          name: "scuttle_active_accounts",
          help: "Distinct signed-in accounts that sent telemetry within the window.",
          type: "gauge",
          samples: INSTALL_WINDOWS.map(([window, ms]) => ({
            name: "scuttle_active_accounts",
            labels: { window },
            value: count(
              "SELECT COUNT(*) AS n FROM telemetry_accounts WHERE last_seen_at >= ?",
              now - ms,
            ),
          })),
        },
        {
          name: "scuttle_users_total",
          help: "Signed-up Scuttle Cloud users.",
          type: "gauge",
          samples: [
            {
              name: "scuttle_users_total",
              labels: {},
              value: count("SELECT COUNT(*) AS n FROM users"),
            },
          ],
        },
        {
          name: "scuttle_linked_environments_total",
          help: "Paired environments, by heartbeat status.",
          type: "gauge",
          samples: [
            {
              name: "scuttle_linked_environments_total",
              labels: { status: "online" },
              value: online,
            },
            {
              name: "scuttle_linked_environments_total",
              labels: { status: "offline" },
              value: environments - online,
            },
          ],
        },
        {
          name: "scuttle_app_starts_total",
          help: "App starts reported by anonymous telemetry.",
          type: "counter",
          samples: appStarts.map((row) => ({
            name: "scuttle_app_starts_total",
            labels: {
              os_platform: row.os_platform,
              is_desktop: row.is_desktop === 1 ? "true" : "false",
              app_version: row.app_version,
            },
            value: row.count,
          })),
        },
        {
          name: "scuttle_http_requests_total",
          help: "HTTP requests served since the process started, by route pattern and status.",
          type: "counter",
          samples: [...requests.values()].map(({ route, status, count: value }) => ({
            name: "scuttle_http_requests_total",
            labels: { route, status },
            value,
          })),
        },
      ];
    };

    const render = Effect.fn("MetricsService.render")(function* () {
      return yield* tryDb("renderMetrics", () => renderPrometheus(collect()));
    });

    return MetricsService.of({ recordRequest, render });
  }),
);
