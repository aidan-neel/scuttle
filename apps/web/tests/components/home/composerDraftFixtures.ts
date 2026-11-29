import type { DraftStorage } from "../../../src/components/home/composerDraftStorage.ts";
import type { ComposerSegment } from "../../../src/components/home/composerEmbeds.ts";

export const EVERY_EMBED_DRAFT: ReadonlyArray<ComposerSegment> = [
  { kind: "embed", embed: { kind: "command", id: "c1", command: "plan", label: "/plan" } },
  { kind: "text", text: " fix the\nbug in " },
  {
    kind: "embed",
    embed: {
      kind: "context",
      id: "x1",
      target: "file",
      key: "file:src/a.ts",
      label: "a.ts",
      path: "src/a.ts",
      subtitle: "src",
      token: "[a.ts](src/a.ts)",
    },
  },
  {
    kind: "embed",
    embed: {
      kind: "skill",
      id: "s1",
      skillId: "review",
      command: "/review",
      name: "Review",
      description: "Review code",
    },
  },
  {
    kind: "embed",
    embed: {
      kind: "image",
      id: "i1",
      name: "shot.png",
      mimeType: "image/png",
      sizeBytes: 42,
      previewUrl: null,
      attachment: { id: "att-1", kind: "image", name: "shot.png", mimeType: "image/png" },
    },
  },
  {
    kind: "embed",
    embed: {
      kind: "file",
      id: "f1",
      name: "notes.md",
      sizeBytes: 5,
      attachment: { name: "notes.md", content: "hello" },
    },
  },
  {
    kind: "embed",
    embed: { kind: "snippet", id: "p1", label: "Pasted text 1", content: "a\nb", lineCount: 2 },
  },
  { kind: "text", text: " thanks" },
];

export const memoryStorage = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial));
  const storage: DraftStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
  return { storage, items };
};
