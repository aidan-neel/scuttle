import { describe, expect, test } from "bun:test";
import type { ModelSelection, ProviderSnapshot, ScuttleSkill } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import {
  buildSlashContent,
  parseCompactCommandPrompt,
  type SlashView,
} from "@/components/home/ComposerSlashMenu.tsx";
import { modelFavoriteKey } from "@/lib/modelFavorites.ts";

const model = (slug: string, name: string): ProviderSnapshot["models"][number] => ({
  slug,
  name,
  efforts: ["low", "medium", "high", "xhigh"],
  defaultEffort: "high",
});

const PROVIDER: ProviderSnapshot = {
  id: ProviderId.make("claude"),
  kind: "claude",
  name: "claude",
  enabled: true,
  status: "ready",
  binaryPath: "",
  launchArgs: "",
  models: [model("claude-opus-5-5", "Claude Opus 5.5"), model("opus-mini", "Opus Mini")],
  checkedAt: "2026-12-04T00:00:00.000Z",
};

const SELECTION: ModelSelection = {
  providerId: PROVIDER.id,
  providerKind: "claude",
  model: "claude-opus-5-5",
  effort: "high",
};

const skill = (id: string, description = `The ${id} skill`): ScuttleSkill => ({
  id,
  command: `/scuttle:${id}`,
  name: id,
  description,
  path: `/skills/${id}/SKILL.md`,
  source: "vendored",
  hidden: false,
});

const SKILLS = [
  skill("go"),
  skill("design"),
  skill("council"),
  skill("deslop"),
  skill("tdd", "Fix a bug test-first"),
  skill("testing-best-practices", "Rules for tests"),
];

const noop = () => undefined;

const OPTIONS: Parameters<typeof buildSlashContent>[0] = {
  providers: [PROVIDER],
  modelSelection: SELECTION,
  onModelSelectionChange: noop,
  interactionMode: "default",
  onInteractionModeChange: noop,
  onCompact: noop,
  onClear: noop,
  onNewThread: noop,
  view: { kind: "root" },
  query: "",
  drill: noop,
  run: noop,
  embed: noop,
  insert: noop,
};

const content = (query: string, view: SlashView = { kind: "root" }) =>
  buildSlashContent({ ...OPTIONS, view, query }, () => false, SKILLS);

const ids = (query: string, view?: SlashView) =>
  content(query, view).sections.flatMap((section) => section.items.map((item) => item.id));

describe("slash menu ranking", () => {
  test("highlights Model before Plan mode for /mo", () => {
    expect(ids("mo")).toEqual(["model", "plan"]);
  });

  test("highlights Plan mode first for /pl and Reasoning first for /re", () => {
    expect(ids("pl")[0]).toBe("plan");
    expect(ids("re")[0]).toBe("reasoning");
  });

  test("lists commands in declaration order before featured skills for an empty query", () => {
    const sections = content("").sections;

    expect(sections[0]?.items.map((item) => item.id)).toEqual([
      "plan",
      "model",
      "reasoning",
      "new",
      "compact",
      "clear",
    ]);
    expect(sections[1]?.items.map((item) => item.id)).toEqual([
      "skill:go",
      "skill:design",
      "skill:council",
      "skill:deslop",
      "skill:tdd",
      "skill:testing-best-practices",
    ]);
  });

  test("leads with skills when a skill matches better than every command", () => {
    expect(ids("de")).toEqual(["skill:design", "skill:deslop", "plan", "model"]);
    expect(content("de").sections.map((section) => section.label)).toEqual(["Skills", "Commands"]);
    expect(content("mo").sections.map((section) => section.label)).toEqual([undefined]);
  });

  test("keeps commands first when the best command and skill match tie", () => {
    expect(ids("c")[0]).toBe("compact");
    expect(ids("c")).toContain("skill:council");
    expect(ids("c")).toContain("clear");
  });

  test("leads with clear for /cl and /clear", () => {
    expect(ids("cl")[0]).toBe("clear");
    expect(ids("clear")[0]).toBe("clear");
  });

  test("shows Compact only when available", () => {
    expect(ids("compact")[0]).toBe("compact");
    const unavailable = buildSlashContent(
      { ...OPTIONS, onCompact: undefined, query: "compact" },
      () => false,
      SKILLS,
    );
    expect(
      unavailable.sections.flatMap((section) => section.items.map((item) => item.id)),
    ).not.toContain("compact");
  });

  test("omits clear when no clear handler is given", () => {
    const withoutClear = buildSlashContent(
      { ...OPTIONS, onClear: undefined, query: "clear" },
      () => false,
      SKILLS,
    );

    expect(
      withoutClear.sections.flatMap((section) => section.items.map((i) => i.id)),
    ).not.toContain("clear");
  });

  test("ranks a skill id prefix above a skill description match", () => {
    expect(ids("test")).toEqual(["skill:testing-best-practices", "skill:tdd"]);
  });

  test("matches the full skill command, including the skuttle spelling", () => {
    expect(ids("scuttle:go")[0]).toBe("skill:go");
    expect(ids("skuttle:go")[0]).toBe("skill:go");
  });

  test("caps skills at 12 for an empty query and 20 for a search", () => {
    const many = Array.from({ length: 25 }, (_, index) => skill(`extra-${index}`));
    const skillCount = (query: string) =>
      buildSlashContent({ ...OPTIONS, query }, () => false, many).sections.find(
        (section) => section.label === "Skills",
      )?.items.length;

    expect(skillCount("")).toBe(12);
    expect(skillCount("extra")).toBe(20);
  });

  test("ranks a prefix match first in the reasoning submenu", () => {
    expect(ids("e", { kind: "reasoning" })).toEqual(["effort:xhigh", "effort:medium"]);
  });

  test("ranks a prefix match first in the model submenu", () => {
    expect(ids("op", { kind: "model" })[0]).toBe(
      `model:${modelFavoriteKey(PROVIDER.id, "opus-mini")}`,
    );
  });
});

describe("slash submenu current item", () => {
  const currentId = (modelSelection: ModelSelection, view: SlashView) =>
    buildSlashContent({ ...OPTIONS, modelSelection, view }, () => false, SKILLS).currentId;

  test("names the current effort in the reasoning submenu", () => {
    expect(currentId({ ...SELECTION, effort: "xhigh" }, { kind: "reasoning" })).toBe(
      "effort:xhigh",
    );
  });

  test("names the current model in the model submenu, even when it is not first", () => {
    expect(currentId({ ...SELECTION, model: "opus-mini" }, { kind: "model" })).toBe(
      `model:${modelFavoriteKey(PROVIDER.id, "opus-mini")}`,
    );
  });

  test("names no current item at the root", () => {
    expect(currentId(SELECTION, { kind: "root" })).toBeUndefined();
  });
});

describe("thread commands", () => {
  const COMMANDS = ["side", "fork", "fork-summary", "goal", "swarm"];

  test("lists all five in a thread and types the chosen one", () => {
    const inserted: string[] = [];
    const items = buildSlashContent(
      { ...OPTIONS, threadCommands: true, insert: (text) => inserted.push(text) },
      () => false,
      SKILLS,
    ).sections.flatMap((section) => section.items);
    const shown = items.filter(({ id }) => COMMANDS.includes(id));

    expect(shown.map(({ label, hint }) => [hint, label])).toEqual([
      ["/side", "Open side chat"],
      ["/fork", "Fork this thread"],
      ["/fork-summary", "Fork with summary"],
      ["/goal", "Set a goal"],
      ["/swarm", "Plan a swarm"],
    ]);
    for (const { onSelect } of shown) onSelect();
    expect(inserted).toEqual(["/side ", "/fork ", "/fork-summary ", "/goal ", "/swarm "]);
  });

  test("ranks the typed command first", () => {
    const first = (query: string) =>
      buildSlashContent({ ...OPTIONS, threadCommands: true, query }, () => false, SKILLS)
        .sections[0]?.items[0]?.id;

    expect(COMMANDS.map(first)).toEqual(COMMANDS);
  });

  test("leaves them out where no thread can run them", () => {
    expect(ids("").filter((id) => COMMANDS.includes(id))).toEqual([]);
  });
});

describe("parseCompactCommandPrompt", () => {
  test("accepts a bare command and trims focus text", () => {
    expect(parseCompactCommandPrompt("/compact", 0)).toEqual({ kind: "compact", focus: undefined });
    expect(parseCompactCommandPrompt("  /compact  focus text ", 0)).toEqual({
      kind: "compact",
      focus: "focus text",
    });
    expect(parseCompactCommandPrompt("  /compact  ", 0)).toEqual({
      kind: "compact",
      focus: undefined,
    });
  });

  test("keeps other words and attachments as messages", () => {
    expect(parseCompactCommandPrompt("/compaction", 0)).toEqual({ kind: "none" });
    expect(parseCompactCommandPrompt("/compactfoo", 0)).toEqual({ kind: "none" });
    expect(parseCompactCommandPrompt("/compact", 1)).toEqual({ kind: "none" });
  });
});
