import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
  type ComposerSegment,
  createSnippetEmbed,
  storedImageEmbed,
} from "../../../src/components/home/composerEmbeds.ts";
import { serializeComposerSegments } from "../../../src/components/home/composerSerialize.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type TurnModule = typeof import("../../../src/components/thread/ThreadTurnView.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

const SNIPPET_TEXT = "alpha\nbeta\ngamma";
const SHOT = { id: "4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", name: "shot.png", sizeBytes: 2048 };

const segments: ReadonlyArray<ComposerSegment> = [
  { kind: "text", text: "compare " },
  { kind: "embed", embed: storedImageEmbed({ ...SHOT, mimeType: "image/png" }, null) },
  { kind: "text", text: " with " },
  { kind: "embed", embed: createSnippetEmbed(SNIPPET_TEXT, 1) },
];

const sentTurn = (): ThreadTurn => {
  const draft = serializeComposerSegments(segments);
  if (draft === null) throw new Error("Expected a draft");

  return {
    id: TurnId.make("turn-1"),
    threadId: ThreadId.make("thread-1"),
    userMessage: draft.prompt,
    promptChips: [...draft.promptChips],
    attachments: [...draft.attachments],
    assistantMessage: "",
    thinkingText: "",
    modelSelection: {
      providerId: ProviderId.make("claude"),
      providerKind: "claude",
      model: "claude-opus-5-5",
    },
    activities: [],
    approvals: [],
    status: "completed",
    startedAt: "2026-12-04T00:00:00.000Z",
  };
};

let isoLayoutEffect: Record<string, unknown>;
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let turnModule: TurnModule;
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  turnModule = await import("../../../src/components/thread/ThreadTurnView.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const turnView = (turn: ThreadTurn) => (
  <turnModule.ThreadTurnView
    turn={turn}
    returnFocusId="composer"
    onRespondApproval={async () => undefined}
  />
);

const mountTurn = async (turn: ThreadTurn) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(turnView(turn)));
  return container;
};

const chip = (container: HTMLElement, kind: string) => {
  const found = container.querySelector<HTMLElement>(
    `[data-user-bubble] [data-chip-kind="${kind}"]`,
  );
  if (found === null) throw new Error(`Expected a ${kind} chip in the sent message`);
  return found;
};

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

describe("composer embeds survive the send round trip", () => {
  test("the sent message shows the image and snippet chips in place of placeholder text", () => {
    const html = renderToStaticMarkup(turnView(sentTurn()));

    expect(html).toContain('data-label="Image #1"');
    expect(html).toContain('data-label="Pasted · 3 lines"');
    expect(html).not.toContain("[Snippet:");
    expect(html.indexOf("compare")).toBeLessThan(html.indexOf('data-label="Image #1"'));
    expect(html.indexOf('data-label="Image #1"')).toBeLessThan(html.indexOf("with"));
  });

  test("an image-only message still shows its chip", () => {
    const turn = { ...sentTurn(), userMessage: "", promptChips: [] };
    const imageOnly: ThreadTurn = {
      ...turn,
      attachments: (turn.attachments ?? []).slice(0, 1),
      promptChips: [{ start: 0, end: 0, chip: { kind: "image", attachment: 0 } }],
    };

    expect(renderToStaticMarkup(turnView(imageOnly))).toContain('data-label="Image #1"');
  });

  test("clicking the image chip opens the image preview", async () => {
    const container = await mountTurn(sentTurn());

    await act(async () => chip(container, "image").click());
    await settle();

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("shot.png");
  });

  test("clicking the snippet chip shows the pasted text", async () => {
    const container = await mountTurn(sentTurn());

    await act(async () => chip(container, "snippet").click());
    await settle();

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Pasted text 1");
    expect(dialog?.querySelector("pre")?.textContent).toBe(SNIPPET_TEXT);
  });
});
