import { afterEach, describe, expect, test } from "bun:test";
import { captureOutput } from "./support/captureOutput.ts";
import { type CloudHarness, bootCloud } from "./support/cloudHarness.ts";

let cloud: CloudHarness;

afterEach(async () => {
  await cloud.stop();
});

const common = {
  installId: "0f8fad5b-d9cb-469f-a165-70867728950e",
  appVersion: "0.2.0",
  osPlatform: "darwin",
  isDesktop: true,
  timestamp: "2026-12-01T12:00:00.000Z",
};

const turn = (overrides: Record<string, unknown> = {}) => ({
  eventType: "turn_completed",
  ...common,
  provider: "claude",
  model: "claude-opus-5-5",
  inputTokens: 1200,
  outputTokens: 300,
  cacheReadTokens: 50,
  cacheWriteTokens: 10,
  durationMs: 4000,
  costUsd: 0.25,
  ...overrides,
});

const sendBatch = (harness: CloudHarness, events: Array<unknown>, token?: string) =>
  harness.call("/v1/telemetry/events", { body: { events }, ...(token ? { token } : {}) });

const installId = (index: number) =>
  `0f8fad5b-d9cb-469f-a165-7086772895${index.toString().padStart(2, "0")}`;

const sendFrom = (harness: CloudHarness, clientIp: string, events: Array<unknown>) =>
  harness.call("/v1/telemetry/events", {
    body: { events },
    headers: { "X-Forwarded-For": clientIp },
  });

describe("telemetry ingest", () => {
  test.each(["prompt", "userId", "email", "filePath"])(
    "rejects an event carrying %p with 400",
    async (field) => {
      cloud = await bootCloud();

      const response = await sendBatch(cloud, [turn({ [field]: "secret value" })]);

      expect(response.status).toBe(400);
      expect(await response.text()).toContain(field);
    },
  );

  test("rejects a body over 64 KiB with 413, with or without Content-Length", async () => {
    cloud = await bootCloud();
    const huge = JSON.stringify({ events: [turn({ model: "x".repeat(70 * 1024) })] });

    const declared = await fetch(`${cloud.handle.url}/v1/telemetry/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: huge,
    });
    const streamed = await fetch(`${cloud.handle.url}/v1/telemetry/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(huge));
          controller.close();
        },
      }),
    });

    expect(declared.status).toBe(413);
    expect(streamed.status).toBe(413);
  });

  test("accepts a valid batch with 202, ignores Authorization, and exposes the counts in /metrics", async () => {
    cloud = await bootCloud();

    const accepted = await sendBatch(
      cloud,
      [
        turn(),
        turn({ durationMs: 45_000, costUsd: 0.5 }),
        turn({ durationMs: 4_000_000 }),
        { eventType: "app_started", ...common },
      ],
      "scs_not-a-real-session-token",
    );
    const metrics = await (await cloud.call("/metrics")).text();
    const series = 'provider="claude",model="claude-opus-5-5"';

    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toEqual({ accepted: 4 });
    expect(metrics).toContain(`scuttle_turns_total{${series}} 3`);
    expect(metrics).toContain(`scuttle_tokens_total{${series},direction="input"} 3600`);
    expect(metrics).toContain(`scuttle_tokens_total{${series},direction="cache_write"} 30`);
    expect(metrics).toContain(`scuttle_turn_duration_ms_bucket{${series},le="5000"} 1`);
    expect(metrics).toContain(`scuttle_turn_duration_ms_bucket{${series},le="60000"} 2`);
    expect(metrics).toContain(`scuttle_turn_duration_ms_bucket{${series},le="1800000"} 2`);
    expect(metrics).toContain(`scuttle_turn_duration_ms_bucket{${series},le="+Inf"} 3`);
    expect(metrics).toContain(`scuttle_turn_duration_ms_sum{${series}} 4049000`);
    expect(metrics).toContain(`scuttle_turn_duration_ms_count{${series}} 3`);
    expect(metrics).toContain(`scuttle_cost_usd_total{${series}} 1`);
    expect(metrics).toContain('scuttle_active_installs{window="24h"} 1');
    expect(metrics).toContain(
      'scuttle_app_starts_total{os_platform="darwin",is_desktop="true",app_version="0.2.0"} 1',
    );
    expect(metrics).toContain(
      'scuttle_http_requests_total{route="/v1/telemetry/events",status="202"} 1',
    );
    expect(metrics).toContain("# TYPE scuttle_turn_duration_ms histogram");
  });

  test("folds model series past the 500 cap into other/other", async () => {
    cloud = await bootCloud();
    const events = Array.from({ length: 501 }, (_, index) => turn({ model: `gpt-${index}` }));

    for (let offset = 0; offset < events.length; offset += 100) {
      await sendBatch(cloud, events.slice(offset, offset + 100));
    }
    const metrics = await (await cloud.call("/metrics")).text();

    expect(metrics).toContain('scuttle_turns_total{provider="claude",model="gpt-499"} 1');
    expect(metrics).not.toContain('model="gpt-500"');
    expect(metrics).toContain('scuttle_turns_total{provider="other",model="other"} 1');
  });

  test("records a model outside the known public families as other", async () => {
    cloud = await bootCloud();

    const accepted = await sendBatch(cloud, [
      turn({ model: "acme-internal-finetune" }),
      turn({ model: "gpt-6.2-sol" }),
    ]);
    const metrics = await (await cloud.call("/metrics")).text();

    expect(accepted.status).toBe(202);
    expect(metrics).toContain('scuttle_turns_total{provider="claude",model="other"} 1');
    expect(metrics).toContain('scuttle_turns_total{provider="claude",model="gpt-6.2-sol"} 1');
    expect(metrics).not.toContain("acme-internal-finetune");
  });

  test("lets one address register at most 5 new installs an hour but still counts every event", async () => {
    cloud = await bootCloud({ SCUTTLE_CLOUD_TRUST_PROXY: "1" });
    const flood = Array.from({ length: 7 }, (_, index) => turn({ installId: installId(index) }));

    const accepted = await sendFrom(cloud, "203.0.113.9", flood);
    const repeat = await sendFrom(cloud, "203.0.113.9", flood.slice(0, 5));
    const otherAddress = await sendFrom(cloud, "198.51.100.7", [turn({ installId: installId(7) })]);
    const afterCap = await (await cloud.call("/metrics")).text();
    cloud.clock.advance(60 * 60_000);
    await sendFrom(cloud, "203.0.113.9", [turn({ installId: installId(8) })]);
    const nextHour = await (await cloud.call("/metrics")).text();

    expect(await accepted.json()).toEqual({ accepted: 7 });
    expect(repeat.status).toBe(202);
    expect(otherAddress.status).toBe(202);
    expect(afterCap).toContain('scuttle_turns_total{provider="claude",model="claude-opus-5-5"} 13');
    expect(afterCap).toContain('scuttle_active_installs{window="24h"} 6');
    expect(nextHour).toContain('scuttle_active_installs{window="24h"} 7');
  });
});

describe("install retention", () => {
  test("deletes install hashes not seen for 31 days", async () => {
    cloud = await bootCloud();
    const day = 24 * 60 * 60_000;

    await sendBatch(cloud, [turn({ installId: installId(1) })]);
    cloud.clock.advance(32 * day);
    await sendBatch(cloud, [turn({ installId: installId(2) })]);
    cloud.clock.advance(-32 * day);
    const metrics = await (await cloud.call("/metrics")).text();

    expect(metrics).toContain('scuttle_active_installs{window="24h"} 1');
  });
});

describe("proxy headers without SCUTTLE_CLOUD_TRUST_PROXY", () => {
  test("log one warning, with no address in it", async () => {
    const output = captureOutput();
    try {
      cloud = await bootCloud();
      await sendFrom(cloud, "203.0.113.9", [turn()]);
      await sendFrom(cloud, "203.0.113.10", [turn()]);
    } finally {
      output.restore();
    }
    const warnings = output.text().match(/SCUTTLE_CLOUD_TRUST_PROXY=1/g) ?? [];

    expect(warnings).toHaveLength(1);
    expect(output.text()).not.toContain("203.0.113");
    expect(output.text()).not.toContain("127.0.0.1");
  });
});

describe("/metrics access", () => {
  test("requires the metrics token when one is configured", async () => {
    cloud = await bootCloud({ SCUTTLE_CLOUD_METRICS_TOKEN: "metrics-secret" });

    const missing = await cloud.call("/metrics");
    const wrong = await cloud.call("/metrics", { token: "metrics-secreT" });
    const right = await cloud.call("/metrics", { token: "metrics-secret" });

    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(right.status).toBe(200);
    expect(right.headers.get("content-type")).toBe("text/plain; version=0.0.4; charset=utf-8");
  });

  test("allows only a local, unproxied scraper when no token is configured", async () => {
    cloud = await bootCloud({ SCUTTLE_CLOUD_TRUST_PROXY: "1" });

    const local = await cloud.call("/metrics");
    const remote = await cloud.call("/metrics", { headers: { "X-Forwarded-For": "203.0.113.9" } });
    const spoofed = await cloud.call("/metrics", {
      headers: { "X-Forwarded-For": "127.0.0.1, 203.0.113.9" },
    });

    expect(local.status).toBe(200);
    expect(remote.status).toBe(403);
    expect(spoofed.status).toBe(403);
  });
});
