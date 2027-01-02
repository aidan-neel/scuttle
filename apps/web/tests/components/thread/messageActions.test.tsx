import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";

type TurnModule = typeof import("../../../src/components/thread/ThreadTurnView.tsx");

const textTurn: ThreadTurn = {
  id: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  userMessage: "Tidy the sidebar",
  assistantMessage: "Looks good",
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

const imageOnlyTurn: ThreadTurn = {
  ...textTurn,
  userMessage: "",
  attachments: [
    {
      id: "4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
      kind: "image",
      name: "shot.png",
      mimeType: "image/png",
      sizeBytes: 2048,
    },
  ],
};

let turnModule: TurnModule;

beforeAll(async () => {
  GlobalRegistrator.register();
  turnModule = await import("../../../src/components/thread/ThreadTurnView.tsx");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const message = (turn: ThreadTurn) => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <turnModule.ThreadTurnView
      turn={turn}
      returnFocusId="composer"
      onRespondApproval={async () => undefined}
    />,
  );
  const found = host.querySelector("[data-user-message]");
  if (found === null) throw new Error("no message");
  return found;
};

describe("message actions", () => {
  test("a sent message has no buttons", () => {
    expect(message(textTurn).querySelectorAll("button")).toHaveLength(0);
  });

  test("an image-only message takes no row below its images", () => {
    const sent = message(imageOnlyTurn);

    expect(sent.querySelector("[data-user-bubble]")).toBeNull();
    expect(sent.children).toHaveLength(1);
    expect(sent.querySelector("img, button")).not.toBeNull();
  });
});
