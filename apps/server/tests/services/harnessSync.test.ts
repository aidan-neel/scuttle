import { describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { HarnessSyncState } from "@scuttle/contracts";
import {
  collectHarnessSkills,
  unlinkHarnessSkill,
} from "../../src/services/skills/harnessSkills.ts";
import {
  type HarnessStandardsSource,
  type HarnessSyncSource,
  inspectLocalHarnesses,
  removeHarnessStandards,
  syncLocalHarnesses,
} from "../../src/services/skills/harnessSync.ts";
import { SCUTTLE_BLOCK_BEGIN, SCUTTLE_BLOCK_END } from "../../src/services/skills/managedBlock.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const ASTACK_BLOCK = [
  "<!-- BEGIN astack: managed by ~/astack/setup. Edits inside this block are overwritten. -->",
  "@~/astack/AGENTS.md",
  "<!-- END astack -->",
].join("\n");

const standards: HarnessStandardsSource = {
  kind: "on",
  contentFor: (provider) =>
    ["Shared rules.", ...(provider ? [`Rules for ${provider}.`] : [])].join("\n\n"),
};

const scuttleBlock = (content: string) =>
  `${SCUTTLE_BLOCK_BEGIN}\n${content}\n${SCUTTLE_BLOCK_END}`;

const writeSkill = (root: string, id: string) => {
  const dir = NodePath.join(root, id);
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(dir, "SKILL.md"),
    `---\nname: ${id}\ndescription: The ${id} skill.\n---\nDo it.\n`,
  );
  return dir;
};

describe("harness sync", () => {
  const temp = useTempDirs();

  const makeHome = (...installed: ReadonlyArray<string>) => {
    const homeDir = temp.make("scuttle-harness-home-");
    for (const dir of installed) {
      NodeFS.mkdirSync(NodePath.join(homeDir, dir), { recursive: true });
    }
    const personalDir = NodePath.join(homeDir, ".scuttle", "skills");
    writeSkill(personalDir, "control-ui");
    const source = (source: HarnessStandardsSource = { kind: "off" }): HarnessSyncSource => ({
      homeDir,
      personalDir,
      skills: collectHarnessSkills(personalDir, []),
      standards: source,
    });
    return { homeDir, personalDir, source, path: (file: string) => NodePath.join(homeDir, file) };
  };

  const harness = (harnesses: ReadonlyArray<HarnessSyncState>, id: string) =>
    harnesses.find((entry) => entry.id === id)!;

  test("links skills into every installed harness, including Muse Code", () => {
    const home = makeHome(".claude", ".codex", ".local/share/muse");

    const before = inspectLocalHarnesses(home.source());
    const synced = syncLocalHarnesses(home.source());

    expect(before.map((entry) => [entry.id, entry.status])).toEqual([
      ["scuttle", "synced"],
      ["claude", "behind"],
      ["codex", "behind"],
      ["antigravity", "not-installed"],
      ["muse", "behind"],
      ["opencode", "not-installed"],
      ["devin", "not-installed"],
      ["mistral-vibe", "not-installed"],
      ["cursor", "not-installed"],
    ]);
    expect(synced.syncedCount).toBe(3);
    expect(harness(synced.harnesses, "muse")).toMatchObject({
      path: home.path(".agents/skills"),
      status: "synced",
      linkedCount: 1,
    });
    expect(NodeFS.existsSync(home.path(".claude/skills/control-ui/SKILL.md"))).toBe(true);
  });

  test("links external skills and removes only the links to the one being uninstalled", () => {
    const home = makeHome(".claude", ".codex");
    const checkout = writeSkill(home.path(".scuttle/external-skills"), "release-notes");
    const ownFolder = writeSkill(home.path(".claude/skills"), "kept");
    const skills = collectHarnessSkills(home.personalDir, [
      { id: "release-notes", source: checkout },
    ]);
    syncLocalHarnesses({ ...home.source(), skills });
    expect(NodeFS.existsSync(home.path(".agents/skills/release-notes/SKILL.md"))).toBe(true);

    unlinkHarnessSkill({ id: "release-notes", source: checkout, homeDir: home.homeDir });
    unlinkHarnessSkill({ id: "kept", source: checkout, homeDir: home.homeDir });

    expect(NodeFS.readdirSync(home.path(".agents/skills"))).toEqual(["control-ui"]);
    expect(NodeFS.readdirSync(home.path(".claude/skills")).toSorted()).toEqual([
      "control-ui",
      "kept",
    ]);
    expect(NodeFS.existsSync(NodePath.join(checkout, "SKILL.md"))).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(ownFolder, "SKILL.md"))).toBe(true);
  });

  test("leaves instruction files alone while standards sync is off", () => {
    const home = makeHome(".claude");
    NodeFS.writeFileSync(home.path(".claude/CLAUDE.md"), "My rules.\n");

    const { harnesses } = syncLocalHarnesses(home.source());

    expect(harness(harnesses, "claude").standards).toMatchObject({ kind: "off" });
    expect(NodeFS.readFileSync(home.path(".claude/CLAUDE.md"), "utf8")).toBe("My rules.\n");
  });

  test("gives each harness the shared standards and only its own model instructions", () => {
    const home = makeHome(
      ".claude",
      ".codex",
      ".gemini",
      ".config/muse",
      ".config/opencode",
      ".config/devin",
      ".cursor",
    );

    const { harnesses } = syncLocalHarnesses(home.source(standards));

    const expected = {
      ".claude/CLAUDE.md": "Shared rules.\n\nRules for claude.",
      ".codex/AGENTS.md": "Shared rules.\n\nRules for codex.",
      ".gemini/GEMINI.md": "Shared rules.\n\nRules for antigravity.",
      ".config/muse/AGENTS.md": "Shared rules.\n\nRules for muse.",
      ".config/opencode/AGENTS.md": "Shared rules.\n\nRules for opencode.",
      ".config/devin/AGENTS.md": "Shared rules.",
    };
    for (const [file, content] of Object.entries(expected)) {
      expect(NodeFS.readFileSync(home.path(file), "utf8")).toBe(`${scuttleBlock(content)}\n`);
    }
    expect(harness(harnesses, "claude").standards.kind).toBe("synced");
    expect(harness(harnesses, "cursor").standards).toEqual({ kind: "unsupported" });
  });

  test("keeps user text and the astack block byte for byte, and undoes itself cleanly", () => {
    const home = makeHome(".claude");
    const file = home.path(".claude/CLAUDE.md");
    const original = `\uFEFF# Mine\r\n\r\n${ASTACK_BLOCK.replaceAll("\n", "\r\n")}\r\n`;
    NodeFS.writeFileSync(file, original);

    const { harnesses } = syncLocalHarnesses(home.source(standards));
    const written = NodeFS.readFileSync(file, "utf8");
    const leftovers = removeHarnessStandards(home.homeDir);

    expect(harness(harnesses, "claude").standards).toEqual({
      kind: "synced",
      path: file,
      hasAstackBlock: true,
    });
    expect(written.startsWith(original)).toBe(true);
    expect(written.slice(original.length)).toBe(
      `\r\n${scuttleBlock("Shared rules.\n\nRules for claude.").replaceAll("\n", "\r\n")}\r\n`,
    );
    expect(leftovers).toEqual([]);
    expect(NodeFS.readFileSync(file, "utf8")).toBe(original);
  });

  test("updates its block in place and reports an outdated one as behind", () => {
    const home = makeHome(".codex");
    const file = home.path(".codex/AGENTS.md");
    NodeFS.writeFileSync(file, `Above\n\n${scuttleBlock("Old rules.")}\n\nBelow\n`);

    const before = inspectLocalHarnesses(home.source(standards));
    syncLocalHarnesses(home.source(standards));

    expect(harness(before, "codex").standards.kind).toBe("behind");
    expect(NodeFS.readFileSync(file, "utf8")).toBe(
      `Above\n\n${scuttleBlock("Shared rules.\n\nRules for codex.")}\n\nBelow\n`,
    );
  });

  test("deletes an instruction file that held nothing but its own block", () => {
    const home = makeHome(".gemini");
    syncLocalHarnesses(home.source(standards));

    removeHarnessStandards(home.homeDir);

    expect(NodeFS.existsSync(home.path(".gemini/GEMINI.md"))).toBe(false);
  });

  test.each([
    ["an unfinished Scuttle block", `${SCUTTLE_BLOCK_BEGIN}\nhalf\n`, "Scuttle block markers"],
    [
      "an unfinished astack block",
      ASTACK_BLOCK.replace("<!-- END astack -->", ""),
      "astack block markers",
    ],
    ["two Scuttle blocks", `${scuttleBlock("a")}\n${scuttleBlock("b")}\n`, "Scuttle block markers"],
    [
      "a Scuttle block inside the astack block",
      ASTACK_BLOCK.replace("@~/astack/AGENTS.md", scuttleBlock("a")),
      "overlap",
    ],
  ])("reports %s as a conflict and writes nothing", (_case, text, reason) => {
    const home = makeHome(".claude");
    const file = home.path(".claude/CLAUDE.md");
    NodeFS.writeFileSync(file, text);

    const { harnesses } = syncLocalHarnesses(home.source(standards));

    expect(harness(harnesses, "claude").standards).toMatchObject({
      kind: "conflict",
      detail: expect.stringContaining(reason),
    });
    expect(NodeFS.readFileSync(file, "utf8")).toBe(text);
  });

  test("refuses standards that carry block markers themselves", () => {
    const home = makeHome(".claude");

    const { harnesses } = syncLocalHarnesses(
      home.source({ kind: "on", contentFor: () => ASTACK_BLOCK }),
    );

    expect(harness(harnesses, "claude").standards.kind).toBe("conflict");
    expect(NodeFS.existsSync(home.path(".claude/CLAUDE.md"))).toBe(false);
  });

  test.skipIf(process.platform === "win32")(
    "never writes through a linked instruction file",
    () => {
      const home = makeHome(".config/devin");
      const shared = home.path("shared.md");
      NodeFS.writeFileSync(shared, "Shared elsewhere.\n");
      NodeFS.symlinkSync(shared, home.path(".config/devin/AGENTS.md"));

      const { harnesses } = syncLocalHarnesses(home.source(standards));

      expect(harness(harnesses, "devin").standards).toMatchObject({ kind: "conflict" });
      expect(NodeFS.readFileSync(shared, "utf8")).toBe("Shared elsewhere.\n");
    },
  );
});
