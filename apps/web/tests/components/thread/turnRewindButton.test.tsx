import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";

type TurnModule = typeof import("../../../src/components/thread/ThreadTurnView.tsx");

const AT = "2026-12-04T00:00:00.000Z";
const REWIND = 'aria-label="Rewind to before this message"';

const imageOnlyTurn: ThreadTurn = {
  id: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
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
  startedAt: AT,
};

let turnModule: TurnModule;

beforeAll(async () => {
  GlobalRegistrator.register();
  turnModule = await import("../../../src/components/thread/ThreadTurnView.tsx");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const render = (onRewind?: (turnId: string) => void) =>
  renderToStaticMarkup(
    <turnModule.ThreadTurnView
      turn={imageOnlyTurn}
      onRewind={onRewind}
      returnFocusId="composer"
      onRespondApproval={async () => undefined}
    />,
  );

describe("turn rewind button", () => {
  it("shows on an image-only message when the turn can rewind", () => {
    expect(render(() => undefined)).toContain(REWIND);
  });

  it("is absent when the turn cannot rewind", () => {
    expect(render()).not.toContain(REWIND);
  });
});
