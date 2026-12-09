import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { CONTEXT_BREAKDOWN_KEYS, type ServerPushEvent, type TurnUsage } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { makeMcpSessionRegistry } from "../../src/mcp/McpSessionRegistry.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import { awaitTurn, findTurn, runApp, startThread } from "../support/appRun.ts";
import { gitSync } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const RULES = "Always run the full suite before reporting. ".repeat(30);
const SKILL = "---\nname: Deploy\ndescription: Ship it to staging\n---\nRun the deploy script.\n";

describe("turn context breakdown with a scanned repo", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  const settledBreakdown = async (files: Readonly<Record<string, string>>) => {
    const { repo } = temp.gitRepo("scuttle-repo-breakdown-");
    for (const [file, content] of Object.entries(files)) {
      const abs = NodePath.join(repo, file);
      NodeFS.mkdirSync(NodePath.dirname(abs), { recursive: true });
      NodeFS.writeFileSync(abs, content);
    }
    gitSync(repo, "add", ".");
    gitSync(repo, "commit", "-qm", "repo context");
    const usage: TurnUsage = { inputTokens: 40_000, outputTokens: 10 };
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        input.emit({ kind: "session", providerSessionId: "s-1" });
        return { finalText: "ok", providerSessionId: "s-1", usage };
      },
    );
    let events: ReadonlyArray<ServerPushEvent> = [];

    await runApp(
      (published) =>
        Effect.gen(function* () {
          events = published;
          yield* startThread(repo, "repo-breakdown", "Look around");
          yield* awaitTurn(published, { userMessage: "Look around" });
        }),
      makeAppLayer({ dbPath: ":memory:" }, undefined, undefined, makeMcpSessionRegistry()),
    );

    return findTurn(events, { userMessage: "Look around" })?.usage?.contextBreakdown;
  };

  it("reports non-zero rules and skills for a repo with instructions and a skill", async () => {
    const withRepo = await settledBreakdown({
      "AGENTS.md": RULES,
      ".agents/skills/deploy/SKILL.md": SKILL,
    });
    const bare = await settledBreakdown({ "README.md": "# bare\n" });

    expect(withRepo).toBeDefined();
    expect(bare).toBeDefined();
    if (!withRepo || !bare) return;
    expect(withRepo.rules).toBeGreaterThan(bare.rules);
    expect(withRepo.skills).toBeGreaterThan(bare.skills);
    expect(CONTEXT_BREAKDOWN_KEYS.reduce((total, key) => total + withRepo[key], 0)).toBe(40_010);
  });
});
