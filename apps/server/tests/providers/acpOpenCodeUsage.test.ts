import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ProviderConfig } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { createAcpAdapter } from "../../src/providers/acpAdapter.ts";
import type { HarnessEvent } from "../../src/providers/types.ts";
import { parseAcpUsage } from "../../src/providers/usageParsing.ts";
import { removeDir } from "../support/removeDir.ts";
import { writeFakeScript } from "../support/fakeProvider.ts";

const OPENCODE_TURN_TOTALS = {
  inputTokens: 21_000,
  outputTokens: 3_000,
  totalTokens: 190_500,
  thoughtTokens: 1_500,
  cachedReadTokens: 165_000,
};

const fakeOpenCodeAcp = (dir: string, usageUpdate: Record<string, unknown> | null) => {
  const notify = usageUpdate
    ? `process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "oc-sess", update: ${JSON.stringify(usageUpdate)} } }) + "\\n");`
    : "";
  return writeFakeScript(
    dir,
    "fake-opencode",
    `
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
  if (msg.method === "initialize") return reply({ protocolVersion: 1 });
  if (msg.method === "session/new") return reply({ sessionId: "oc-sess" });
  if (msg.method === "session/prompt") {
    ${notify}
    return reply({ stopReason: "end_turn", usage: ${JSON.stringify(OPENCODE_TURN_TOTALS)} });
  }
  reply({});
});
`,
  );
};

const runOpenCodeTurn = async (binaryPath: string) => {
  const config: ProviderConfig = {
    id: ProviderId.make("opencode"),
    kind: "opencode",
    name: "OpenCode",
    enabled: true,
    binaryPath,
    launchArgs: "",
  };
  const events: HarnessEvent[] = [];
  const result = await createAcpAdapter("opencode").runTurn({
    config,
    cwd: NodePath.dirname(binaryPath),
    prompt: "refactor the parser",
    model: "vllm/qwen3-coder",
    runtimeMode: "full-access",
    interactionMode: "default",
    signal: new AbortController().signal,
    emit: (event) => events.push(event),
  });

  return { result, usageEvents: events.filter((event) => event.kind === "usage") };
};

describe("OpenCode ACP context usage", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) removeDir(dir);
  });

  const makeDir = () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-opencode-usage-"));
    tempDirs.push(dir);
    return dir;
  };

  it("does not report whole-turn prompt totals as context occupancy when no usage_update arrives", async () => {
    const { result, usageEvents } = await runOpenCodeTurn(fakeOpenCodeAcp(makeDir(), null));

    expect(result.usage).toBeUndefined();
    expect(usageEvents).toHaveLength(0);
    expect(result.turnTotals).toEqual({
      inputTokens: 21_000,
      outputTokens: 4_500,
      cacheReadTokens: 165_000,
    });
  });

  it("uses the last step's usage_update for occupancy and keeps prompt totals as turn totals", async () => {
    const update = { sessionUpdate: "usage_update", used: 24_000, size: 131_072 };
    const { result, usageEvents } = await runOpenCodeTurn(fakeOpenCodeAcp(makeDir(), update));

    const occupancy = {
      contextTokens: 24_000,
      inputTokens: 0,
      outputTokens: 0,
      contextWindowTokens: 131_072,
    };
    expect(usageEvents).toEqual([{ kind: "usage", usage: occupancy }]);
    expect(result.usage).toEqual(occupancy);
    expect(result.turnTotals).toEqual({
      inputTokens: 21_000,
      outputTokens: 4_500,
      cacheReadTokens: 165_000,
    });
  });

  it("keeps disjoint OpenCode input tokens when totalTokens shows cache reads are separate", () => {
    expect(
      parseAcpUsage({
        usage: { ...OPENCODE_TURN_TOTALS, totalTokens: 34_500, cachedReadTokens: 9_000 },
      }),
    ).toEqual({
      inputTokens: 21_000,
      outputTokens: 4_500,
      cacheReadTokens: 9_000,
    });
  });
});
