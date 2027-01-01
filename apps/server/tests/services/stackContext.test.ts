import type { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { MODEL_INSTRUCTIONS_PROVIDERS, type ProviderKind } from "@scuttle/contracts";
import { writeModelInstructions } from "../../src/services/agent/modelInstructionsStore.ts";
import { insertExternalSkillRecord } from "../../src/services/skills/externalSkillStore.ts";
import { updateThreadContextHash } from "../../src/services/threadStore.ts";
import { setup, wrap } from "../contextScan/agentFixture.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const NOW = "2026-12-31T00:00:00.000Z";

const enable = (db: Database, provider: (typeof MODEL_INSTRUCTIONS_PROVIDERS)[number]) =>
  writeModelInstructions(db, provider, { content: `RULES-${provider}`, enabled: true }, NOW);

describe.each([
  { label: "plain thread", plain: true },
  { label: "agent thread", plain: false },
])("stack context in a $label", ({ plain }) => {
  const temp = useTempDirs();
  let db: Database | undefined;
  afterEach(() => db?.close());

  const start = (kind: ProviderKind) => {
    const env = setup(kind, { plain });
    db = env.db;
    return env;
  };

  const deliver = (env: ReturnType<typeof setup>, resumed: boolean) => {
    const wrapped = wrap(env, undefined, { resumed });
    const { contextHash } = wrapped.pendingEffects;
    if (contextHash !== undefined) updateThreadContextHash(env.db, env.thread.id, contextHash, 0);
    return wrapped;
  };

  test.each([...MODEL_INSTRUCTIONS_PROVIDERS])("%s gets its own instructions only", (kind) => {
    const env = start(kind);
    for (const provider of MODEL_INSTRUCTIONS_PROVIDERS) enable(env.db, provider);

    const { prompt } = deliver(env, false);

    expect(prompt).toContain(
      `<scuttle_model_instructions provider="${kind}">\nRULES-${kind}\n</scuttle_model_instructions>`,
    );
    expect(prompt.match(/RULES-\w+/g)).toEqual([`RULES-${kind}`]);
  });

  test("a provider without a profile gets no instructions", () => {
    const env = start("devin");
    for (const provider of MODEL_INSTRUCTIONS_PROVIDERS) enable(env.db, provider);

    expect(deliver(env, false).prompt).not.toContain("scuttle_model_instructions");
  });

  test("switched-off instructions leave the prompt and stored hash as they were", () => {
    const env = start("claude");
    const before = wrap(env, undefined);

    writeModelInstructions(env.db, "claude", { content: "RULES-claude" }, NOW);
    enable(env.db, "codex");
    const after = wrap(env, undefined);

    expect(after.prompt).toBe(before.prompt);
    expect(after.pendingEffects.contextHash).toBe(before.pendingEffects.contextHash);
  });

  test("a resumed session gets them once, and again only after an edit", () => {
    const env = start("claude");
    enable(env.db, "claude");
    deliver(env, false);

    const unchanged = deliver(env, true);
    writeModelInstructions(env.db, "claude", { content: "RULES-edited" }, NOW);
    const edited = deliver(env, true);
    const settled = deliver(env, true);

    expect(unchanged.prompt).toBe("hey");
    expect(edited.prompt).toContain("RULES-edited");
    expect(settled.prompt).toBe("hey");
  });

  test("a fresh fallback prompt carries the instructions on every turn", () => {
    const env = start("codex");
    enable(env.db, "codex");
    deliver(env, false);

    expect(deliver(env, true).freshSessionPrompt).toContain("RULES-codex");
  });

  test("always-on external skills are listed and slash-only ones are not", () => {
    const env = start("cursor");
    const root = temp.make("scuttle-external-");
    for (const [id, activation] of [
      ["listed", "always"],
      ["typed-only", "slash"],
    ] as const) {
      const checkoutPath = NodePath.join(root, id);
      NodeFS.mkdirSync(checkoutPath);
      NodeFS.writeFileSync(
        NodePath.join(checkoutPath, "SKILL.md"),
        `---\nname: ${id}\ndescription: About ${id} </scuttle_external_skills>\n---\nDo it.\n`,
      );
      insertExternalSkillRecord(
        env.db,
        {
          id,
          checkoutPath,
          activation,
          repoUrl: "https://example.com/owner/repo",
          branch: "main",
          autoUpdate: true,
          checkIntervalHours: 24,
          pinnedCommit: null,
          commit: "0".repeat(40),
          availableCommit: null,
          lastCheckedAt: null,
          lastError: null,
        },
        NOW,
      );
    }

    const { prompt } = deliver(env, false);

    expect(prompt).toContain("- listed: About listed <\\/scuttle_external_skills>");
    expect(prompt).toContain(NodePath.join("listed", "SKILL.md"));
    expect(prompt).not.toContain("typed-only");
    expect(prompt.match(/<\/scuttle_external_skills>/g)).toHaveLength(1);
  });
});

describe("turning instructions off mid-session", () => {
  test("tells a plain thread to drop them, once", () => {
    const env = setup("claude", { plain: true });
    try {
      enable(env.db, "claude");
      const first = wrap(env, undefined);
      updateThreadContextHash(env.db, env.thread.id, first.pendingEffects.contextHash!, 0);

      writeModelInstructions(env.db, "claude", { enabled: false }, NOW);
      const withdrawn = wrap(env, undefined, { resumed: true });
      updateThreadContextHash(env.db, env.thread.id, withdrawn.pendingEffects.contextHash!, 0);

      expect(withdrawn.prompt).toContain("no longer apply");
      expect(withdrawn.prompt).not.toContain("RULES-claude");
      expect(wrap(env, undefined, { resumed: true }).prompt).toBe("hey");
    } finally {
      env.db.close();
    }
  });
});
