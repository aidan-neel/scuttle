import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { $createParagraphNode, $getRoot, type LexicalEditor } from "lexical";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { ComposerEmbed } from "../../../src/components/home/composerEmbeds.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type EmbedNodeModule = typeof import("../../../src/components/home/ComposerEmbedNode.tsx");

let client: ClientModule;
let embedNode: EmbedNodeModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  embedNode = await import("../../../src/components/home/ComposerEmbedNode.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const attachment = (name: string, mimeType: string) => ({
  id: `att-${name}`,
  name,
  mimeType,
  sizeBytes: 512,
});

const context = (target: "thread" | "file" | "folder", label: string): ComposerEmbed => ({
  kind: "context",
  id: `${target}-1`,
  target,
  key: `${target}:1`,
  label,
  token: `@${label}`,
});

const EMBEDS: ReadonlyArray<readonly [string, ComposerEmbed, string]> = [
  [
    "agent",
    {
      kind: "context",
      id: "agent-1",
      target: "agent",
      key: "agent:1",
      label: "Sivir Builder",
      token: "@Sivir Builder",
      avatar: { shape: "burst", color: "teal" },
    },
    "Sivir Builder",
  ],
  ["thread", context("thread", "LOOP5 regressions"), "LOOP5 regressions"],
  ["context file", context("file", "tsconfig.json"), "tsconfig.json"],
  ["folder", context("folder", "componnents"), "componnents"],
  [
    "attached file",
    {
      kind: "file",
      id: "file-1",
      name: "README.md",
      sizeBytes: 512,
      attachment: attachment("README.md", "text/markdown"),
    },
    "README.md",
  ],
  [
    "image",
    {
      kind: "image",
      id: "image-1",
      name: "shott.png",
      sizeBytes: 512,
      previewUrl: null,
      attachment: attachment("shott.png", "image/png"),
    },
    "shott.png",
  ],
  [
    "skill",
    {
      kind: "skill",
      id: "skill-1",
      skillId: "sivir-review",
      command: "/sivir-revew",
      name: "Sivir review",
      description: "Review with Sivir",
    },
    "/sivir-revew",
  ],
  ["command", { kind: "command", id: "command-1", command: "plan", label: "/plan" }, "/plan"],
  [
    "snippet",
    { kind: "snippet", id: "snippet-1", label: "Pasted text 1", content: "a\nb", lineCount: 2 },
    "Pasted · 2 lines",
  ],
];

const visibleTextNodes = (element: HTMLElement): ReadonlyArray<string> => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const texts: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim();
    if (text) texts.push(text);
  }
  return texts;
};

async function mountWithEmbed(embed: ComposerEmbed) {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);

  const editorRef: { current: LexicalEditor | null } = { current: null };
  await act(async () =>
    root?.render(
      <LexicalComposer
        initialConfig={{
          namespace: "composer-embed-spellcheck-test",
          nodes: [embedNode.ComposerEmbedNode],
          onError: (error) => {
            throw error;
          },
        }}
      >
        <EditorRefPlugin editorRef={editorRef} />
        <PlainTextPlugin
          contentEditable={<ContentEditable aria-label="Task" />}
          ErrorBoundary={LexicalErrorBoundary}
        />
      </LexicalComposer>,
    ),
  );

  const editor = editorRef.current;
  if (!editor) throw new Error("Composer failed to mount");

  await act(async () =>
    editor.update(
      () => {
        const paragraph = $createParagraphNode().append(embedNode.$createComposerEmbedNode(embed));
        $getRoot().clear().append(paragraph);
      },
      { discrete: true },
    ),
  );

  const chip = container.querySelector<HTMLElement>("[data-embed-kind]");
  const host = chip?.parentElement;
  if (!chip || !host) throw new Error("Embed chip did not render");

  return { chip, host };
}

describe("composer embed chips opt out of spell-check", () => {
  for (const [name, embed, label] of EMBEDS) {
    test(`the ${name} chip and its decorator host carry spellcheck="false"`, async () => {
      const { chip, host } = await mountWithEmbed(embed);

      expect(host.getAttribute("spellcheck")).toBe("false");
      expect(host.getAttribute("contenteditable")).toBe("false");
      expect(chip.getAttribute("spellcheck")).toBe("false");
      expect(chip.getAttribute("contenteditable")).toBe("false");
    });

    test(`the ${name} chip draws its label without DOM text that WebKit could spell-check`, async () => {
      const { chip } = await mountWithEmbed(embed);
      const labels = [...chip.querySelectorAll<HTMLElement>("[data-label]")].map(
        (element) => element.dataset.label,
      );

      expect(visibleTextNodes(chip)).toEqual([]);
      expect(labels).toContain(label);
    });
  }
});
