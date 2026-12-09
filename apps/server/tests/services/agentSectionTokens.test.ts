import * as NodePath from "node:path";
import { describe, expect, it } from "bun:test";
import { charsToTokens } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { createProjectAgent, runApp } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const VENDORED_ROOT = NodePath.resolve(import.meta.dir, "../../../../vendor/astack");

describe("wrapPromptForThread section tokens", () => {
  const temp = useTempDirs();

  it("weighs an agent's instructions as rules and its harness framing as system", async () => {
    const { repo } = temp.gitRepo("scuttle-sections-");
    const instructions = "Always run the full suite before reporting. ".repeat(40);

    await runApp((_events) =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const { db } = yield* Sqlite.SqliteDatabase;
        const agents = yield* AgentService.AgentService;
        const { agent } = yield* createProjectAgent(repo, "repo");
        yield* agents.update(agent.id, { instructionsMd: instructions });
        const thread = readThreadById(db, agent.primaryThreadId)!;
        const wrap = (userPrompt: string) =>
          wrapPromptForThread({ db, thread, userPrompt, apiBaseUrl: config.apiBaseUrlRef.url });
        const { sectionTokens } = wrap("Plan the work");

        expect(sectionTokens.rules).toBe(charsToTokens(instructions.trim().length));
        expect(sectionTokens.system).toBeGreaterThan(sectionTokens.rules);
        expect(sectionTokens.environment).toBeGreaterThan(0);
        expect(sectionTokens.skills).toBe(0);
        expect(wrap("A different message").sectionTokens).toEqual(sectionTokens);
      }),
    );
  });

  it("counts a skill preamble as skills and nothing else", async () => {
    const { repo } = temp.gitRepo("scuttle-sections-skill-");

    await runApp((_events) =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const { db } = yield* Sqlite.SqliteDatabase;
        const { agent } = yield* createProjectAgent(repo, "repo");
        const thread = readThreadById(db, agent.primaryThreadId)!;
        const input = { db, thread, apiBaseUrl: config.apiBaseUrlRef.url };
        const plain = wrapPromptForThread({ ...input, userPrompt: "/go fix it" });
        const withSkill = wrapPromptForThread({
          ...input,
          userPrompt: "/go fix it",
          skillsRoot: VENDORED_ROOT,
        });

        expect(plain.sectionTokens.skills).toBe(0);
        expect(withSkill.sectionTokens.skills).toBeGreaterThan(50);
        expect(withSkill.sectionTokens.system).toBe(plain.sectionTokens.system);
        expect(withSkill.sectionTokens.rules).toBe(plain.sectionTokens.rules);
      }),
    );
  });
});
