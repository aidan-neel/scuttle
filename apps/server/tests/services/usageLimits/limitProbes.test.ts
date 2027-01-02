import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ProviderConfig } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { probeAntigravityLimits } from "../../../src/services/usage/limits/antigravityLimits.ts";
import { probeClaudeLimits } from "../../../src/services/usage/limits/claudeLimits.ts";
import { probeGrokLimits } from "../../../src/services/usage/limits/grokLimits.ts";
import { probeCodexLimits } from "../../../src/services/usage/limits/codexLimits.ts";
import type { LimitProbeContext } from "../../../src/services/usage/limits/limitWindows.ts";
import { useTempDirs } from "../../support/tempDirs.ts";

const NOW_MS = Date.parse("2026-12-07T18:00:00.000Z");
const temp = useTempDirs();

const config = (overrides: Partial<ProviderConfig> = {}): ProviderConfig => ({
  id: ProviderId.make("claude"),
  kind: "claude",
  name: "Claude",
  enabled: true,
  binaryPath: "",
  launchArgs: "",
  ...overrides,
});

interface RecordedRequest {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

const fakeFetch = (respond: (url: string) => Response) => {
  const requests: RecordedRequest[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, init });
    return respond(url);
  }) as typeof fetch;
  return { fetchFn, requests };
};

const context = (overrides: Partial<LimitProbeContext>): LimitProbeContext => ({
  config: config(),
  homeDir: undefined,
  fetch: fakeFetch(() => new Response("{}", { status: 500 })).fetchFn,
  nowMs: NOW_MS,
  signal: new AbortController().signal,
  ...overrides,
});

const writeFile = (dir: string, relative: string, content: string) => {
  const file = NodePath.join(dir, relative);
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, content);
};

describe("probeClaudeLimits", () => {
  it("reports unavailable without a saved sign-in and makes no request", async () => {
    const { fetchFn, requests } = fakeFetch(() => Response.json({}));
    const result = await probeClaudeLimits(
      context({ homeDir: temp.make("claude-"), fetch: fetchFn }),
    );

    expect(result).toMatchObject({ kind: "unavailable" });
    expect(requests).toHaveLength(0);
  });

  it("reports an expired sign-in without calling the API", async () => {
    const home = temp.make("claude-");
    writeFile(
      home,
      ".credentials.json",
      JSON.stringify({
        claudeAiOauth: { accessToken: "token-abc", expiresAt: NOW_MS - 1 },
      }),
    );
    const { fetchFn, requests } = fakeFetch(() => Response.json({}));
    const result = await probeClaudeLimits(context({ homeDir: home, fetch: fetchFn }));

    expect(result).toEqual({ kind: "unavailable", message: expect.stringContaining("expired") });
    expect(requests).toHaveLength(0);
  });

  it("reads windows from the OAuth usage endpoint and keeps the token out of the result", async () => {
    const home = temp.make("claude-");
    writeFile(
      home,
      ".credentials.json",
      JSON.stringify({
        claudeAiOauth: { accessToken: "token-abc", expiresAt: NOW_MS + 60_000 },
      }),
    );
    const { fetchFn, requests } = fakeFetch(() =>
      Response.json({ five_hour: { utilization: 50, resets_at: "2026-12-07T20:00:00Z" } }),
    );
    const result = await probeClaudeLimits(context({ homeDir: home, fetch: fetchFn }));

    expect(result).toMatchObject({ kind: "windows", source: "probe" });
    expect(JSON.stringify(result)).not.toContain("token-abc");
    expect(new Headers(requests[0]?.init?.headers).get("authorization")).toBe("Bearer token-abc");
  });

  it("reports an HTTP failure as unavailable", async () => {
    const home = temp.make("claude-");
    writeFile(home, ".credentials.json", JSON.stringify({ claudeAiOauth: { accessToken: "t" } }));
    const { fetchFn } = fakeFetch(() => new Response("", { status: 429 }));
    const result = await probeClaudeLimits(context({ homeDir: home, fetch: fetchFn }));

    expect(result).toEqual({ kind: "unavailable", message: expect.stringContaining("429") });
  });
});

describe("probeCodexLimits", () => {
  it("reads the newest local rollout that carries plan limits", async () => {
    const home = temp.make("codex-");
    const tokenCount = (used: number) =>
      JSON.stringify({
        payload: {
          type: "token_count",
          rate_limits: { limit_id: "codex", primary: { used_percent: used, window_minutes: 300 } },
        },
      });
    writeFile(home, "sessions/2026/12/06/rollout-a.jsonl", `${tokenCount(10)}\n`);
    writeFile(home, "sessions/2026/12/07/rollout-b.jsonl", '{"payload":{"type":"other"}}\n');
    writeFile(home, "sessions/2026/12/07/rollout-c.jsonl", `${tokenCount(88)}\n`);

    const result = await probeCodexLimits(
      context({ config: config({ kind: "codex" }), homeDir: home }),
    );

    expect(result).toMatchObject({ kind: "windows", source: "local" });
    expect(result.kind === "windows" ? result.windows[0]?.usedPercent : null).toBe(88);
  });

  it("reads an archived rollout when it is newer than the active ones", async () => {
    const home = temp.make("codex-");
    const tokenCount = (used: number) =>
      JSON.stringify({
        payload: {
          type: "token_count",
          rate_limits: { limit_id: "codex", primary: { used_percent: used, window_minutes: 300 } },
        },
      });
    writeFile(home, "sessions/2026/12/06/rollout-2026-12-06T1.jsonl", `${tokenCount(10)}\n`);
    writeFile(home, "archived_sessions/rollout-2026-12-08T1.jsonl", `${tokenCount(71)}\n`);

    const result = await probeCodexLimits(
      context({ config: config({ kind: "codex" }), homeDir: home }),
    );

    expect(result.kind === "windows" ? result.windows[0]?.usedPercent : null).toBe(71);
  });

  it("reports unavailable when Codex has no sessions yet", async () => {
    const result = await probeCodexLimits(
      context({ config: config({ kind: "codex" }), homeDir: temp.make("codex-") }),
    );

    expect(result).toMatchObject({ kind: "unavailable" });
  });
});

describe("probeAntigravityLimits", () => {
  const antigravity = (authMethod?: ProviderConfig["authMethod"]) =>
    config({
      id: ProviderId.make("antigravity"),
      kind: "antigravity",
      ...(authMethod ? { authMethod } : {}),
    });

  it("skips accounts that are not signed in with Google", async () => {
    const { fetchFn, requests } = fakeFetch(() => Response.json({}));
    const result = await probeAntigravityLimits(
      context({ config: antigravity("gemini-api-key"), homeDir: temp.make("ag-"), fetch: fetchFn }),
    );

    expect(result).toMatchObject({ kind: "unavailable" });
    expect(requests).toHaveLength(0);
  });

  it("reports an expired CLI token without calling Google", async () => {
    const home = temp.make("ag-");
    writeFile(
      home,
      "antigravity-acp/antigravity-oauth-token",
      JSON.stringify({
        token: { access_token: "ya29.secret", expiry: "2026-12-07T17:00:00Z" },
      }),
    );
    const { fetchFn, requests } = fakeFetch(() => Response.json({}));
    const result = await probeAntigravityLimits(
      context({ config: antigravity(), homeDir: home, fetch: fetchFn }),
    );

    expect(result).toEqual({ kind: "unavailable", message: expect.stringContaining("expired") });
    expect(requests).toHaveLength(0);
  });

  it("refreshes the ACP token and reads the quota summary", async () => {
    const home = temp.make("ag-");
    writeFile(
      home,
      "antigravity-acp/acp_token.json",
      JSON.stringify({
        client_id: "cid",
        client_secret: "csecret",
        refresh_token: "rtoken",
        project_id: "proj",
      }),
    );
    const { fetchFn, requests } = fakeFetch((url) =>
      url.includes("oauth2")
        ? Response.json({ access_token: "fresh-token", expires_in: 3600 })
        : Response.json({
            buckets: [{ bucketId: "gemini-5h", window: "5h", remainingFraction: 0.4 }],
          }),
    );
    const result = await probeAntigravityLimits(
      context({ config: antigravity(), homeDir: home, fetch: fetchFn }),
    );

    expect(result).toMatchObject({ kind: "windows", source: "probe" });
    expect(JSON.stringify(result)).not.toContain("fresh-token");
    expect(requests.map((request) => new URL(request.url).host)).toEqual([
      "oauth2.googleapis.com",
      "daily-cloudcode-pa.googleapis.com",
    ]);
    expect(requests[1]?.init?.body).toBe(JSON.stringify({ project: "proj" }));
  });

  it("degrades when every quota endpoint fails", async () => {
    const home = temp.make("ag-");
    writeFile(
      home,
      "antigravity-acp/antigravity-oauth-token",
      JSON.stringify({
        token: { access_token: "ya29.ok", expiry: "2026-12-08T00:00:00Z" },
      }),
    );
    const { fetchFn, requests } = fakeFetch(() => new Response("", { status: 503 }));
    const result = await probeAntigravityLimits(
      context({ config: antigravity("oauth-business"), homeDir: home, fetch: fetchFn }),
    );

    expect(result).toMatchObject({ kind: "unavailable" });
    expect(new URL(requests[0]?.url ?? "").host).toBe("cloudcode-pa.googleapis.com");
  });

  it("falls back to antigravity-cli when antigravity-acp has no token", async () => {
    const home = temp.make("ag-");
    writeFile(
      home,
      "antigravity-cli/antigravity-oauth-token",
      JSON.stringify({
        token: { access_token: "ya29.cli-token", expiry: "2026-12-08T00:00:00Z" },
      }),
    );
    const { fetchFn } = fakeFetch(() =>
      Response.json({
        buckets: [{ bucketId: "gemini-5h", window: "5h", remainingFraction: 0.75 }],
      }),
    );
    const result = await probeAntigravityLimits(
      context({ config: antigravity(), homeDir: home, fetch: fetchFn }),
    );

    expect(result).toMatchObject({ kind: "windows", source: "probe" });
  });
});

describe("probeGrokLimits", () => {
  it("reads only the latest valid billing window in this instance", async () => {
    const homeDir = temp.make("grok-");
    const ctx = context({ homeDir });
    const record = (percent: number, end: string) =>
      JSON.stringify({
        msg: "billing: fetched credits config",
        ctx: {
          config: {
            creditUsagePercent: percent,
            currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", end },
          },
        },
      });
    const path = "logs/unified.jsonl";
    expect((await probeGrokLimits(ctx)).kind).toBe("unavailable");
    const end = "2026-12-10T00:00:00.000Z";
    writeFile(homeDir, path, [record(4, end), record(31, end), "unrelated", "{"].join("\n"));
    expect(await probeGrokLimits(ctx)).toMatchObject({
      source: "local",
      windows: [{ kind: "weekly", usedPercent: 31, remainingPercent: 69, resetsAt: end }],
    });
    for (const line of [record(101, end), record(40, "2026-12-05")]) {
      writeFile(homeDir, path, line);
      expect((await probeGrokLimits(ctx)).kind).toBe("unavailable");
    }
  });
});
