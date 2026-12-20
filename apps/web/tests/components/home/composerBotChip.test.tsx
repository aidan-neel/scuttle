import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { $createParagraphNode, $getRoot, type LexicalEditor } from "lexical";
import { act } from "react";
import type { Root } from "react-dom/client";
import { LeadIdentityContext } from "../../../src/components/agents/leadIdentity.ts";
import { createAgentEmbed } from "../../../src/components/home/composerEmbeds.ts";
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

const SIVIR = {
  id: "agent-sivir",
  name: "Sivir Builder",
  purpose: "Builds the UI",
  projectName: "sivir-ui",
} as const;

async function mountEditor(plain = false) {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);

  const editorRef: { current: LexicalEditor | null } = { current: null };
  await act(async () =>
    root?.render(
      <LeadIdentityContext value={plain ? null : undefined}>
        <LexicalComposer
          initialConfig={{
            namespace: "composer-bot-chip-test",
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
        </LexicalComposer>
      </LeadIdentityContext>,
    ),
  );

  const editor = editorRef.current;
  if (!editor) throw new Error("Composer failed to mount");

  return { container, editor };
}

const chipAvatar = (container: HTMLElement) => {
  const chip = container.querySelector<HTMLElement>('[data-embed-target="agent"]');
  if (!chip) throw new Error("Bot chip did not render");
  const bots = [...chip.querySelectorAll<HTMLElement>(".bot-identicon")];
  const otherSvgs = [...chip.querySelectorAll("svg")].filter(
    (svg) => svg.closest(".bot-identicon") === null,
  );

  return {
    avatarCount: bots.length + otherSvgs.length,
    isBotIdenticon: bots.length === 1,
    shape: bots[0]?.dataset.shape,
    color: bots[0]?.dataset.color,
    mood: bots[0]?.dataset.mood,
  };
};

async function insertAgentChip(agent: Parameters<typeof createAgentEmbed>[0], plain = false) {
  const { container, editor } = await mountEditor(plain);
  await act(async () =>
    editor.update(
      () => {
        const chip = embedNode.$createComposerEmbedNode(createAgentEmbed(agent));
        $getRoot().clear().append($createParagraphNode().append(chip));
      },
      { discrete: true },
    ),
  );

  return chipAvatar(container);
}

async function restoreAgentChip(embed: Record<string, unknown>) {
  const { container, editor } = await mountEditor();
  const paragraph = {
    type: "paragraph",
    version: 1,
    direction: null,
    format: "",
    indent: 0,
    textFormat: 0,
    textStyle: "",
    children: [{ type: "composer-embed", version: 1, embed }],
  };
  const json = JSON.stringify({
    root: {
      type: "root",
      version: 1,
      direction: null,
      format: "",
      indent: 0,
      children: [paragraph],
    },
  });
  await act(async () => editor.setEditorState(editor.parseEditorState(json)));

  return chipAvatar(container);
}

const legacyAgentEmbed = {
  kind: "context",
  id: "legacy-1",
  target: "agent",
  key: `agent:${SIVIR.id}`,
  label: SIVIR.name,
  token: "@Sivir Builder",
};

describe("composer bot mention chip", () => {
  test("uses a neutral icon for a mention inside a plain thread", async () => {
    expect(await insertAgentChip(SIVIR, true)).toMatchObject({
      avatarCount: 1,
      isBotIdenticon: false,
    });
  });

  test("draws the bot's own avatar, not the generic pixel identicon", async () => {
    const avatar = await insertAgentChip({ ...SIVIR, avatar: { shape: "orb", color: "pink" } });

    expect(avatar).toEqual({
      avatarCount: 1,
      isBotIdenticon: true,
      shape: "orb",
      color: "pink",
      mood: "idle",
    });
  });

  test("draws the avatar the sidebar derives when the bot has none stored", async () => {
    const derived = deriveBotAvatar(SIVIR.id);
    const avatar = await insertAgentChip(SIVIR);

    expect(avatar).toMatchObject({ isBotIdenticon: true, ...derived });
  });

  test("restores an avatar-less chip from an older build with the bot's derived avatar", async () => {
    const derived = deriveBotAvatar(SIVIR.id);
    const avatar = await restoreAgentChip(legacyAgentEmbed);

    expect(avatar).toMatchObject({ avatarCount: 1, isBotIdenticon: true, ...derived });
  });

  for (const [name, corrupt] of [
    ["an unknown shape", { shape: "blob", color: "pink" }],
    ["null", null],
    ["a string", "orb:pink"],
  ] as const) {
    test(`restores a chip whose stored avatar is ${name} without throwing`, async () => {
      const derived = deriveBotAvatar(SIVIR.id);
      const avatar = await restoreAgentChip({ ...legacyAgentEmbed, avatar: corrupt });

      expect(avatar).toMatchObject({ isBotIdenticon: true, ...derived });
    });
  }
});
