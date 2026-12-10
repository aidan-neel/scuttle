import { describe, expect, test } from "bun:test";
import type { PromptChipSpan } from "@scuttle/contracts";
import {
  type ComposerEmbed,
  type ComposerSegment,
  createAgentEmbed,
  createPlanEmbed,
  createSkillEmbed,
  createSnippetEmbed,
} from "@/components/home/composerEmbeds.ts";
import { serializeComposerSegments } from "@/components/home/composerSerialize.ts";

const text = (value: string): ComposerSegment => ({ kind: "text", text: value });
const embed = (value: ComposerEmbed): ComposerSegment => ({ kind: "embed", embed: value });
const image = (name: string): ComposerSegment =>
  embed({
    kind: "image",
    id: name,
    name,
    mimeType: "image/png",
    sizeBytes: 4,
    previewUrl: null,
    attachment: { id: `att-${name}`, kind: "image", name, mimeType: "image/png" },
  });
const snippet = embed(createSnippetEmbed("line 1\nline 2", 1));
const agent = embed(
  createAgentEmbed({
    id: "agent-1",
    name: "Sivir",
    purpose: "",
    projectName: "api",
    avatar: { shape: "orb", color: "pink" },
  }),
);
const skill = embed(
  createSkillEmbed({
    id: "go",
    command: "/scuttle:go",
    name: "go",
    description: "Go",
    path: "/skills/go/SKILL.md",
    source: "vendored",
    hidden: false,
  }),
);

const chipText = (prompt: string, span: PromptChipSpan) => prompt.slice(span.start, span.end);

describe("serializeComposerSegments chips", () => {
  test("gives each embed a chip at its place in the prompt", () => {
    const draft = serializeComposerSegments([
      text("compare "),
      image("before.png"),
      text(" with "),
      snippet,
      text(" and ask "),
      agent,
    ]);
    const prompt = draft?.prompt ?? "";
    const chips = draft?.promptChips ?? [];

    expect(prompt).toBe("compare with [Snippet: Pasted text 1] and ask @Sivir");
    expect(chips.map(({ chip }) => chip.kind)).toEqual(["image", "snippet", "context"]);
    expect(chips[0]).toEqual({ start: 8, end: 8, chip: { kind: "image", attachment: 0 } });
    expect(chips[1]?.chip).toEqual({ kind: "snippet", attachment: 1, lineCount: 2 });
    expect(chipText(prompt, chips[1]!)).toBe("[Snippet: Pasted text 1]");
    expect(chipText(prompt, chips[2]!)).toBe("@Sivir");
  });

  test("numbers attachments in send order so chips point at the right one", () => {
    const draft = serializeComposerSegments([image("a.png"), snippet, image("b.png")]);
    expect(
      draft?.promptChips.map(({ chip }) => ("attachment" in chip ? chip.attachment : -1)),
    ).toEqual([0, 1, 2]);
    expect(draft?.attachments.map(({ name }) => name)).toEqual(["a.png", "Pasted text 1", "b.png"]);
  });

  test("keeps chip offsets right after trimming and hoisting a skill", () => {
    const draft = serializeComposerSegments([
      text("  polish "),
      skill,
      text(" this "),
      snippet,
      text("  "),
    ]);
    const prompt = draft?.prompt ?? "";
    const chips = draft?.promptChips ?? [];

    expect(prompt).toBe("/scuttle:go polish this [Snippet: Pasted text 1]");
    expect(chips.map(({ chip }) => chip.kind)).toEqual(["skill", "snippet"]);
    expect(chipText(prompt, chips[0]!)).toBe("/scuttle:go");
    expect(chipText(prompt, chips[1]!)).toBe("[Snippet: Pasted text 1]");
  });

  test("marks /plan and an image at the end with chips that take no text", () => {
    const draft = serializeComposerSegments([
      embed(createPlanEmbed()),
      text("think "),
      image("x.png"),
    ]);
    expect(draft?.prompt).toBe("think");
    expect(draft?.promptChips).toEqual([
      { start: 0, end: 0, chip: { kind: "command", command: "plan", label: "/plan" } },
      { start: 5, end: 5, chip: { kind: "image", attachment: 0 } },
    ]);
  });

  test("shifts chips by the leading spaces trimmed, never the trailing ones", () => {
    const draft = serializeComposerSegments([
      text("  see "),
      image("a.png"),
      text(" this "),
      image("b.png"),
      text(" now   "),
    ]);
    expect(draft?.prompt).toBe("see this now");
    expect(draft?.promptChips).toEqual([
      { start: 4, end: 4, chip: { kind: "image", attachment: 0 } },
      { start: 9, end: 9, chip: { kind: "image", attachment: 1 } },
    ]);
  });
});
