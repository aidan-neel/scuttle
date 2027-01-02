import { describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import { join, relative } from "node:path";
import { ScuttleSkill } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { defaultServerConfig } from "../../src/config.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { makeAppLayer } from "../../src/server.ts";
import { matchSkillInvocation, SkillService } from "../../src/services/SkillService.ts";
import { harnessSkillDirs } from "../../src/services/skills/harnessSpecs.ts";
import { loadSkillCatalog } from "../../src/services/skills/personalSkills.ts";
import { layer as hubLayer, SkillsHubService } from "../../src/services/skills/SkillsHubService.ts";
import { apiRequest, runApp } from "../support/appRun.ts";
import { CAN_LINK_FILES, linkDir } from "../support/platform.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const writeSkill = (root: string, id: string, description = id) => {
  const path = join(root, id);
  NodeFS.mkdirSync(path, { recursive: true });
  NodeFS.writeFileSync(
    join(path, "SKILL.md"),
    `---\nname: ${id}\ndescription: ${description}\ndisable-model-invocation: true\n---\n\nInstructions.\n`,
  );
  return path;
};

const decodeWorkspace = Schema.decodeUnknownSync(
  Schema.Struct({ skills: Schema.Array(ScuttleSkill) }),
);
const workspaceSkills = () =>
  Effect.gen(function* () {
    const response = yield* apiRequest("GET", "/api/workspace");
    expect(response?.status).toBe(200);
    return decodeWorkspace(yield* Effect.promise(() => response!.json())).skills;
  });

describe("agent skills in the personal catalog", () => {
  const temp = useTempDirs();
  const fixture = () => {
    const home = temp.make("agent-home-");
    const personalDir = join(home, ".scuttle", "skills");
    const shared = join(home, ".agents", "skills");
    const agentDirs = harnessSkillDirs(home, {});
    const roots = {
      personalDir,
      agentDirs,
      extraDirs: [],
      bundled: [],
      external: { skills: [], errors: [] },
    };
    const app = () =>
      makeAppLayer({
        dbPath: ":memory:",
        personalSkillsDir: personalDir,
        agentSkillDirs: agentDirs,
        skillsRoot: join(home, "bundled"),
      });
    return { home, shared, personalDir, roots, app };
  };

  test("discovers shared and provider-native roots, including configured locations", () => {
    const { home, roots } = fixture();
    const dirs = [
      ".agents",
      ".claude",
      ".codex",
      ".gemini",
      ".gemini/config",
      ".gemini/antigravity",
      ".gemini/antigravity-cli",
      ".config/opencode",
      ".opencode",
      ".config/muse",
      ".muse",
      ".local/share/muse",
      ".config/devin",
      ".cursor",
      ".vibe",
      "xdg/opencode",
      "xdg/devin",
      "xdg/muse",
      "custom-claude",
      "custom-codex",
      "custom-opencode",
      "custom-gemini",
      "custom-gemini/config",
      "custom-gemini/antigravity",
      "custom-vibe",
    ];
    const agentDirs = harnessSkillDirs(home, {
      XDG_CONFIG_HOME: join(home, "xdg"),
      CLAUDE_CONFIG_DIR: join(home, "custom-claude"),
      CODEX_HOME: "~/custom-codex",
      OPENCODE_CONFIG_DIR: join(home, "custom-opencode"),
      GEMINI_HOME: join(home, "custom-gemini"),
      VIBE_HOME: join(home, "custom-vibe"),
    });
    dirs.forEach((dir, i) => writeSkill(join(home, dir, "skills"), `skill-${i}`));
    const scan = loadSkillCatalog({ ...roots, agentDirs });
    expect(scan.errors).toEqual([]);
    expect(scan.skills).toHaveLength(dirs.length);
    expect(
      scan.skills.every((s) => s.source === "personal" && s.importedFromAgent && s.hidden),
    ).toBe(true);
    expect(defaultServerConfig({ dbPath: ":memory:" }).agentSkillDirs).toEqual([]);
  });

  test("uses absolute and relative persisted provider homes without running provider setup", async () => {
    const { home, app } = fixture();
    const first = join(home, "work");
    const second = join(home, "other");
    const gemini = join(home, "gemini");
    const shadow = join(home, "shadow");
    writeSkill(join(first, "skills"), "first");
    writeSkill(join(second, "skills"), "second");
    writeSkill(join(gemini, "antigravity/skills"), "custom");
    writeSkill(join(shadow, "config/muse/skills"), "muse");
    await runApp(
      () =>
        Effect.gen(function* () {
          const { db } = yield* SqliteDatabase;
          const insert = db.prepare(`INSERT INTO provider_configs
        (id, kind, name, enabled, binary_path, launch_args, home_path, shadow_home_path, env_json, created_at, updated_at)
        VALUES (?, ?, 'Work', 1, '', '', ?, ?, ?, '', '')`);
          insert.run("work-claude", "claude", relative(process.cwd(), first), null, null);
          insert.run("other-claude", "claude", second, null, null);
          insert.run(
            "work-gemini",
            "antigravity",
            null,
            null,
            JSON.stringify({ GEMINI_HOME: gemini }),
          );
          insert.run("work-muse", "muse", null, relative(process.cwd(), shadow), null);
          expect((yield* workspaceSkills()).map((s) => s.id)).toEqual([
            "custom",
            "first",
            "muse",
            "second",
          ]);
          db.run("DELETE FROM provider_configs WHERE id = 'work-claude'");
          const service = yield* SkillService;
          yield* service.rescan();
          expect((yield* service.list()).map((s) => s.id)).toEqual(["custom", "muse", "second"]);
          expect(NodeFS.readdirSync(shadow)).toEqual(["config"]);
        }),
      app(),
    );
  });

  test("uses explicitly ordered agent folders before the default shared folder", () => {
    const { home, shared, roots } = fixture();
    const claude = join(home, ".claude/skills");
    const codex = join(home, ".codex/skills");
    const source = writeSkill(join(home, "astack"), "hill", "Claude");
    NodeFS.mkdirSync(claude, { recursive: true });
    linkDir(source, join(claude, "hill"));
    writeSkill(shared, "hill", "Shared");
    writeSkill(codex, "hill", "Codex");
    const first = loadSkillCatalog({ ...roots, extraDirs: [claude, codex] });
    expect(first.skills[0]?.description).toBe("Claude");
    expect(first.errors[0]?.reason).toContain("already loads from");
    const other = loadSkillCatalog({ ...roots, extraDirs: [codex, claude] });
    expect(other.skills[0]?.description).toBe("Codex");
  });

  test("syncs a Claude import to Codex without replacing its source or exporting it", async () => {
    const { home, shared, app } = fixture();
    const original = writeSkill(join(home, ".claude/skills"), "hill");
    NodeFS.mkdirSync(join(home, ".codex"));
    await runApp(
      () =>
        Effect.gen(function* () {
          const hub = yield* SkillsHubService;
          const status = yield* hub.getStatus();
          expect(status.personalSkillCount).toBe(1);
          expect(status.harnesses.find((h) => h.id === "codex")?.status).toBe("behind");
          expect(status.harnesses.find((h) => h.id === "claude")?.linkedCount).toBe(1);
          const synced = yield* hub.syncHarnesses();
          expect(synced.harnesses.find((h) => h.id === "codex")).toMatchObject({
            status: "synced",
            linkedCount: 1,
          });
          yield* hub.sync();
          expect(NodeFS.realpathSync(join(shared, "hill"))).toBe(NodeFS.realpathSync(original));
          expect(NodeFS.lstatSync(original).isSymbolicLink()).toBe(false);
          expect((yield* hub.getBundle()).skills).toEqual([]);
        }).pipe(Effect.provide(hubLayer({ homeDir: home }))),
      app(),
    );
  });

  test("rejects an invalid manifest before copying and accepts the corrected edit", async () => {
    const { shared, personalDir, app } = fixture();
    const original = writeSkill(shared, "hill");
    const savedPath = join(personalDir, "hill", "SKILL.md");
    await runApp(
      () =>
        Effect.gen(function* () {
          const bad = yield* apiRequest("PUT", "/api/skills/hill", { content: "Missing metadata" });
          expect(bad?.status).toBe(400);
          expect(NodeFS.existsSync(join(personalDir, "hill"))).toBe(false);
          const content = "---\nname: hill\ndescription: My hill\n---\nEdited.";
          const good = yield* apiRequest("PUT", "/api/skills/hill", { content });
          expect(good?.status).toBe(200);
          expect(yield* Effect.promise(() => good!.json())).toMatchObject({
            skill: { path: NodeFS.realpathSync(savedPath), description: "My hill" },
            content: "Edited.",
          });
          expect(NodeFS.readFileSync(join(original, "SKILL.md"), "utf8")).toContain(
            "Instructions.",
          );
        }),
      app(),
    );
  });

  test("follows astack folder links only in agent roots and merges explicit installs first", () => {
    const { home, personalDir, roots } = fixture();
    const source = writeSkill(join(home, "astack", "skills"), "hill", "Local hill");
    for (const dir of [".agents", ".claude", ".gemini/config"]) {
      const root = join(home, dir, "skills");
      NodeFS.mkdirSync(root, { recursive: true });
      linkDir(source, join(root, "hill"));
    }
    const extra = join(home, "extra");
    const original = loadSkillCatalog(roots).skills[0]!;
    const bundled: ScuttleSkill = { ...original, source: "vendored", description: "Built in" };
    const repo: ScuttleSkill = { ...original, source: "repo", description: "Project" };
    const scan = () =>
      loadSkillCatalog({ ...roots, bundled: [bundled], extraDirs: [join(home, ".claude/skills")] });
    const first = scan();
    expect(scan()).toEqual(first);
    expect(first.errors).toEqual([]);
    expect(first.skills).toEqual([
      expect.objectContaining({
        path: NodeFS.realpathSync(join(source, "SKILL.md")),
        overridesBuiltIn: true,
        source: "personal",
        description: "Local hill",
        command: "/scuttle:hill",
      }),
    ]);
    expect(matchSkillInvocation([repo, ...first.skills], "/hill")?.skill).toEqual(first.skills[0]!);
    expect(matchSkillInvocation([...first.skills, repo], "/repo:hill")?.skill).toBe(repo);
    const external: ScuttleSkill = { ...original, source: "external", description: "Git" };
    expect(
      loadSkillCatalog({ ...roots, external: { skills: [external], errors: [] } }).skills,
    ).toEqual([external]);
    writeSkill(extra, "Hill", "Configured");
    expect(loadSkillCatalog({ ...roots, extraDirs: [extra] }).skills[0]?.description).toBe(
      "Configured",
    );
    writeSkill(personalDir, "HILL", "Edited");
    expect(scan().skills[0]?.description).toBe("Edited");
    expect(scan().errors).toEqual([]);
  });

  test("ignores hidden and non-skill directories and isolates broken links and bad manifests", () => {
    const { home, shared, roots } = fixture();
    writeSkill(shared, ".system");
    writeSkill(shared, "good");
    NodeFS.mkdirSync(join(shared, "synced"));
    linkDir(join(home, "gone"), join(shared, "broken"));
    NodeFS.writeFileSync(join(writeSkill(shared, "bad"), "SKILL.md"), "missing metadata");
    const scan = loadSkillCatalog(roots);
    expect(scan.skills.map((s) => s.id)).toEqual(["good"]);
    expect(scan.errors).toHaveLength(2);
  });

  test.skipIf(!CAN_LINK_FILES)("rejects a linked manifest outside the skill", () => {
    const { home, shared, roots } = fixture();
    const source = writeSkill(home, "elsewhere");
    NodeFS.mkdirSync(join(shared, "escape"), { recursive: true });
    NodeFS.symlinkSync(join(source, "SKILL.md"), join(shared, "escape", "SKILL.md"));
    const scan = loadSkillCatalog(roots);
    expect(scan.skills).toEqual([]);
    expect(scan.errors[0]?.reason).toContain("outside");
  });

  test("refreshes workspace snapshots and publishes changes on rescan without writing imports", async () => {
    const { shared, personalDir, app } = fixture();
    writeSkill(shared, "hill");
    await runApp(
      (events) =>
        Effect.gen(function* () {
          const initial = yield* workspaceSkills();
          expect(initial[0]).toMatchObject({
            id: "hill",
            source: "personal",
            importedFromAgent: true,
          });
          expect(yield* workspaceSkills()).toEqual(initial);
          expect(events.some((e) => e.kind === "skills.catalog.updated")).toBe(false);
          writeSkill(shared, "hill", "Revised");
          writeSkill(shared, "perf");
          const revised = yield* workspaceSkills();
          expect(revised.map((s) => s.description)).toEqual(["Revised", "perf"]);
          NodeFS.renameSync(join(shared, "hill"), join(shared, ".removed"));
          yield* apiRequest("POST", "/api/skill-sources/rescan");
          expect(yield* workspaceSkills()).toEqual([revised[1]!]);
          expect(events).toContainEqual({ kind: "skills.catalog.updated", skills: [revised[1]!] });
          expect(NodeFS.readdirSync(personalDir)).toEqual([]);
        }),
      app(),
    );
  });

  test("does not write through an existing personal junction to an imported source", async () => {
    const { shared, personalDir, app } = fixture();
    const source = writeSkill(shared, "hill");
    const file = join(source, "SKILL.md");
    const before = NodeFS.readFileSync(file, "utf8");
    NodeFS.mkdirSync(personalDir, { recursive: true });
    linkDir(source, join(personalDir, "hill"));
    await runApp(
      () =>
        Effect.gen(function* () {
          const response = yield* apiRequest("PUT", "/api/skills/HILL", {
            content: "Unwanted change",
          });
          expect(response?.status).toBe(400);
          expect(NodeFS.readFileSync(file, "utf8")).toBe(before);
        }),
      app(),
    );
  });

  test("preserves scripts and assets on first edit and reverts to the live source after deleting the copy", async () => {
    const { home, shared, personalDir, app } = fixture();
    const source = writeSkill(join(home, "astack"), "hill");
    NodeFS.mkdirSync(shared, { recursive: true });
    linkDir(source, join(shared, "hill"));
    NodeFS.mkdirSync(join(source, "scripts"));
    NodeFS.writeFileSync(join(source, "scripts/run.sh"), "original");
    NodeFS.writeFileSync(join(source, "asset.bin"), new Uint8Array([255, 0, 1]));
    linkDir(join(home, "astack"), join(source, "outside"));
    await runApp(
      () =>
        Effect.gen(function* () {
          const skills = yield* SkillService;
          const hub = yield* SkillsHubService;
          expect((yield* hub.getStatus()).personalSkillCount).toBe(1);
          expect((yield* hub.getBundle()).skills).toEqual([]);
          expect((yield* skills.getDetail("hill", "scripts/run.sh"))?.content).toBe("original");
          expect(
            (yield* apiRequest("GET", "/api/skills/hill/raw?file=outside/hill/SKILL.md"))?.status,
          ).toBe(404);
          const saved = yield* hub.saveSkillFile("hill", {
            file: "scripts/run.sh",
            content: "edited",
          });
          expect(saved.content).toBe("edited");
          expect(saved.skill.importedFromAgent).toBeUndefined();
          expect(NodeFS.readFileSync(join(source, "scripts/run.sh"), "utf8")).toBe("original");
          expect(NodeFS.existsSync(join(personalDir, "hill/outside"))).toBe(false);
          expect([...NodeFS.readFileSync(join(personalDir, "hill/asset.bin"))]).toEqual([
            255, 0, 1,
          ]);
          writeSkill(join(home, "astack"), "hill", "New upstream");
          yield* skills.rescan();
          expect((yield* skills.list())[0]?.description).toBe("hill");
          yield* hub.deleteSkill("hill");
          expect((yield* skills.list())[0]?.description).toBe("New upstream");
        }),
      app(),
    );
  });
});
