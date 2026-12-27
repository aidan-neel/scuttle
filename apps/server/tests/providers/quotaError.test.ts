import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProviderKind } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { createAcpAdapter } from "../../src/providers/acpAdapter.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { codexAdapter } from "../../src/providers/codexAdapter.ts";
import {
  acpTurnError,
  claudeResultError,
  codexTurnError,
  isClaudeLimitRejection,
  ProviderQuotaError,
} from "../../src/providers/quotaError.ts";
import { JsonRpcResponseError } from "../../src/providers/stdioJsonRpc.ts";
import type { HarnessAdapter } from "../../src/providers/types.ts";
import { writeFakeAcpAgent } from "../support/fakeAcpAgent.ts";
import { writeFakeScript } from "../support/fakeProvider.ts";
import { removeDir } from "../support/removeDir.ts";

const dirs: string[] = [];
const makeDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "scuttle-quota-error-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) removeDir(dir);
});

const failureOf = async (
  adapter: Pick<HarnessAdapter, "runTurn">,
  kind: ProviderKind,
  binaryPath: string,
): Promise<unknown> => {
  try {
    await adapter.runTurn({
      config: {
        id: ProviderId.make(kind),
        kind,
        name: kind,
        enabled: true,
        binaryPath,
        launchArgs: "",
      },
      cwd: tmpdir(),
      prompt: "Go",
      model: "some-model",
      runtimeMode: "full-access",
      interactionMode: "default",
      signal: new AbortController().signal,
      emit: () => {},
    });
  } catch (error) {
    return error;
  }
  throw new Error("The turn did not fail.");
};

const codexFailure = (error: unknown) =>
  failureOf(
    codexAdapter,
    "codex",
    writeFakeScript(
      makeDir(),
      "fake-codex",
      `const rl = (await import("node:readline")).createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...value }) + "\\n");
const results = { "thread/start": { thread: { id: "t" } }, "turn/start": { turn: { id: "u" } } };
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  send({ id: msg.id, result: results[msg.method] ?? {} });
  if (msg.method === "turn/start")
    send({ method: "turn/completed", params: { turn: { id: "u", status: "failed", error: ${JSON.stringify(error)} } } });
});`,
    ),
  );

const claudeFailure = (lines: ReadonlyArray<unknown>) =>
  failureOf(
    claudeAdapter,
    "claude",
    writeFakeScript(
      makeDir(),
      "fake-claude",
      `const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.once("line", () => console.log(${JSON.stringify(lines.map((line) => JSON.stringify(line)).join("\n"))}));`,
    ),
  );
const claudeError = (text: string) => [
  { type: "assistant", message: { model: "<synthetic>", content: [{ type: "text", text }] } },
  { type: "result", is_error: true, result: text },
];

const openCodeFailure = (message: string) => {
  const agent = writeFakeAcpAgent(
    makeDir(),
    { initialize: { protocolVersion: 1 }, "session/new": { sessionId: "s" } },
    { "session/prompt": { code: -32603, message } },
  );
  return failureOf(createAcpAdapter("opencode"), "opencode", agent.binaryPath);
};

const LIMIT_REJECTED = {
  type: "rate_limit_event",
  rate_limit_info: { status: "rejected", rateLimitType: "seven_day" },
};
const LIMIT_WARNING = {
  type: "rate_limit_event",
  rate_limit_info: { status: "allowed_warning", rateLimitType: "seven_day" },
};

describe("a provider turn that runs out of quota", () => {
  it("fails a Codex turn with a quota error", async () => {
    const message = "You've hit your usage limit.";
    const error = await codexFailure({ message, codexErrorInfo: "usageLimitExceeded" });

    expect(error).toBeInstanceOf(ProviderQuotaError);
    expect(error).toHaveProperty("message", message);
  });

  it("fails a Claude turn with a quota error after a rejected limit event", async () => {
    const error = await claudeFailure([LIMIT_REJECTED, ...claudeError("Request not allowed.")]);

    expect(error).toBeInstanceOf(ProviderQuotaError);
  });

  it("fails an OpenCode turn with a quota error", async () => {
    const error = await openCodeFailure("OpenCode Go weekly usage limit reached");

    expect(error).toBeInstanceOf(ProviderQuotaError);
  });
});

describe("telling a used-up quota apart from other failures", () => {
  it.each([
    "usageLimitExceeded",
    "apiKeySpendLimitExceeded",
    "projectSpendLimitExceeded",
    "organizationSpendLimitExceeded",
    "gatewaySpendLimitExceeded",
  ])("reads Codex's %s as quota", (codexErrorInfo) => {
    expect(codexTurnError({ message: "Failed.", codexErrorInfo })).toBeInstanceOf(
      ProviderQuotaError,
    );
  });

  it.each([
    "rateLimitExceeded",
    "serverOverloaded",
    "unauthorized",
    { httpConnectionFailed: { httpStatusCode: 429 } },
  ])("does not read Codex's %p as quota", (codexErrorInfo) => {
    expect(codexTurnError({ message: "Failed.", codexErrorInfo })).not.toBeInstanceOf(
      ProviderQuotaError,
    );
  });

  it("only counts a rejected Claude limit event", () => {
    expect(isClaudeLimitRejection(LIMIT_REJECTED)).toBe(true);
    expect(isClaudeLimitRejection(LIMIT_WARNING)).toBe(false);
  });

  it.each([
    "You've hit your session limit · resets 3pm",
    "You’ve hit your limit · resets Monday",
    "You've hit your monthly spend limit",
    "You're out of extra usage",
    "Claude usage limit reached.",
  ])("reads Claude's %p as quota", (message) => {
    expect(claudeResultError(message, false)).toBeInstanceOf(ProviderQuotaError);
  });

  it.each([
    "API Error: Server is temporarily limiting requests (not your usage limit)",
    "Invalid API key · Please run /login",
    "API Error: Unable to connect to API (ECONNREFUSED)",
  ])("does not read Claude's %p as quota", (message) => {
    expect(claudeResultError(message, false)).not.toBeInstanceOf(ProviderQuotaError);
  });

  it.each([
    "Free usage limit reached, please try again later",
    "Workspace usage limit reached",
    "You've reached the spend limit for this model",
  ])("reads OpenCode's %p as quota", (message) => {
    expect(acpTurnError("opencode", new JsonRpcResponseError(message, -32603))).toBeInstanceOf(
      ProviderQuotaError,
    );
  });

  it.each(["Rate limit exceeded, retrying", "Unauthorized: invalid API key", "fetch failed"])(
    "does not read OpenCode's %p as quota",
    (message) => {
      const error = new JsonRpcResponseError(message, -32603);

      expect(acpTurnError("opencode", error)).toBe(error);
    },
  );

  it("passes through an agent's error when its quota message is unknown", () => {
    const error = new JsonRpcResponseError("Free usage limit reached", -32603);

    expect(acpTurnError("antigravity", error)).toBe(error);
  });
});
