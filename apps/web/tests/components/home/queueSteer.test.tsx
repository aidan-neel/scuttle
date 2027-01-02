import { describe, expect, test } from "bun:test";
import type { ModelSelection, QueuedTurn, SendTurnResult } from "@scuttle/contracts";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import {
  flipDispatchMode,
  isQueueShortcut,
  queuedInsteadOfSteerNotice,
  resolveSendMode,
  toSubmitOutcome,
} from "../../../src/components/home/ComposerBottomBar.tsx";
import { ComposerInputRow } from "../../../src/components/home/ComposerInputRow.tsx";
import { QueuedTurnBubbles } from "../../../src/components/thread/QueuedTurnBubbles.tsx";
import { readPreferences } from "../../../src/components/settings/preferences.ts";

const THREAD_ID = ThreadId.make("thread-1");
const AT = "2026-11-26T00:00:00.000Z";
const SELECTION: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-opus-5-5",
  effort: "high",
};

const queued = (id: string, position: number, extra: Partial<QueuedTurn> = {}): QueuedTurn => ({
  id,
  threadId: THREAD_ID,
  prompt: `Follow-up ${id}`,
  position,
  status: "queued",
  createdAt: AT,
  updatedAt: AT,
  ...extra,
});

const noop = () => undefined;

const renderBubbles = (
  items: ReadonlyArray<QueuedTurn>,
  editingId: string | null = null,
  running = true,
  busyId: string | null = null,
) =>
  renderToStaticMarkup(
    <QueuedTurnBubbles
      items={items}
      running={running}
      editingId={editingId}
      busyId={busyId}
      onSteerNow={noop}
      onEdit={noop}
      onCancelEdit={noop}
      onRemove={noop}
    />,
  );

describe("steer-default dispatch", () => {
  test("a running thread sends with the active mode, which defaults to steer", () => {
    expect(resolveSendMode(true, "steer", false)).toBe("steer");
    expect(resolveSendMode(true, "queue", false)).toBe("queue");
  });

  test("Alt+Enter flips the active mode for one send", () => {
    expect(resolveSendMode(true, "steer", true)).toBe("queue");
    expect(resolveSendMode(true, "queue", true)).toBe("steer");
    expect(flipDispatchMode("steer")).toBe("queue");
  });

  test("an idle thread omits the mode so normal sends are unchanged", () => {
    expect(resolveSendMode(false, "steer", false)).toBeUndefined();
    expect(resolveSendMode(false, "queue", true)).toBeUndefined();
  });

  test("only Alt+Enter without Shift counts as the queue shortcut", () => {
    expect(isQueueShortcut({ key: "Enter", altKey: true, shiftKey: false })).toBe(true);
    expect(isQueueShortcut({ key: "Enter", altKey: false, shiftKey: false })).toBe(false);
    expect(isQueueShortcut({ key: "Enter", altKey: true, shiftKey: true })).toBe(false);
  });
});

describe("dispatch outcome", () => {
  const turn = {
    id: TurnId.make("turn-1"),
    threadId: THREAD_ID,
    userMessage: "x",
    assistantMessage: "",
    thinkingText: "",
    status: "running" as const,
    startedAt: AT,
    modelSelection: SELECTION,
    activities: [],
    approvals: [],
  };

  test("a queued result reports its display position among the current queue", () => {
    const result: SendTurnResult = { kind: "queued", queuedTurn: queued("new", 5) };
    const outcome = toSubmitOutcome(result, [queued("a", 1), queued("b", 3), queued("c", 9)]);
    expect(outcome).toEqual({ kind: "queued", position: 3 });
  });

  test("a steer the server had to queue explains why it waits", () => {
    const result: SendTurnResult = { kind: "queued", queuedTurn: queued("new", 1) };
    expect(queuedInsteadOfSteerNotice("steer", result)).toContain("couldn't be steered right now");
  });

  test("a queue on purpose or a steer that landed shows no notice", () => {
    const result: SendTurnResult = { kind: "queued", queuedTurn: queued("new", 1) };
    expect(queuedInsteadOfSteerNotice("queue", result)).toBeNull();
    expect(queuedInsteadOfSteerNotice(undefined, result)).toBeNull();
    expect(queuedInsteadOfSteerNotice("steer", { kind: "steered", turn })).toBeNull();
  });

  test("steered and started results pass through", () => {
    expect(toSubmitOutcome({ kind: "steered", turn }, [])).toEqual({ kind: "steered" });
    expect(toSubmitOutcome({ kind: "started", turn }, [])).toEqual({ kind: "started" });
  });

  test("activeTurnDispatch preference defaults to steer", () => {
    expect(readPreferences().activeTurnDispatch).toBe("steer");
  });

  const renderRow = (state: { readonly running: boolean; readonly hasDraft: boolean }) =>
    renderToStaticMarkup(
      <ComposerInputRow
        tray={{ kind: "beneath", bar: null }}
        plusMenu={{
          editorRef: { current: null },
          filesAvailable: false,
          onUpload: noop,
          onMention: noop,
          onSkills: noop,
        }}
        onPlanOff={null}
        uploadingCount={0}
        uploadError={null}
        onDismissUploadError={noop}
        running={state.running}
        canSend={state.hasDraft}
        hasDraft={state.hasDraft}
        onStop={noop}
      />,
    );
  const STOP = 'aria-label="Stop running turn"';
  const SEND = 'aria-label="Send message"';

  test("composer input row stays normal with no steer/queue controls", () => {
    for (const hasDraft of [false, true]) {
      const html = renderRow({ running: true, hasDraft });
      expect(html).not.toContain("Steer");
      expect(html).not.toContain("Queue");
    }
  });

  test("an active run with a draft shows only Send, and it is the one submit button", () => {
    const html = renderRow({ running: true, hasDraft: true });
    expect(html).not.toContain(STOP);
    expect(html.match(/type="submit"/g)).toHaveLength(1);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*aria-label="Send message"/);
  });

  test("Stop takes the send slot without a draft, and Send stands alone without a run", () => {
    const running = renderRow({ running: true, hasDraft: false });
    expect(running).toContain(STOP);
    expect(running).not.toContain(SEND);
    const idle = renderRow({ running: false, hasDraft: true });
    expect(idle).toContain(SEND);
    expect(idle).not.toContain(STOP);
  });
});

describe("QueuedTurnBubbles", () => {
  test("routed turns allow removal but not editing", () => {
    const html = renderBubbles([queued("a", 0, { origin: "agent" }), queued("resume:t", 1)]);
    expect(html).not.toContain("Edit queued message");
    expect(html).toContain("Remove queued message 2");
  });
  test("renders no bubbles when the queue is empty", () => {
    expect(renderBubbles([])).not.toContain("<li");
  });

  test("renders muted bubbles in queue order with a spinner, actions and attachment count", () => {
    const html = renderBubbles([
      queued("a", 4),
      queued("b", 7, { attachments: [{ name: "shot.png" }, { name: "log.txt" }] }),
    ]);

    expect(html).toContain('aria-label="Queued messages"');
    expect(html).not.toContain("<header");
    expect(html).not.toContain("Runs after this turn");
    expect(html.match(/data-queued-bubble=""/g)).toHaveLength(2);
    expect(html.match(/aria-label="Queued"/g)).toHaveLength(2);
    expect(html).toContain("text-fg-muted");
    expect(html).toMatch(/Follow-up a.*Follow-up b/);
    expect(html).toContain("2 attachments");
    expect(html.match(/Steer now/g)).toHaveLength(2);
  });

  test("names the edit and remove buttons by the message's place in the queue", () => {
    const html = renderBubbles([queued("a", 4), queued("b", 7)]);

    for (const place of [1, 2]) {
      expect(html).toContain(`aria-label="Edit queued message ${place}"`);
      expect(html).toContain(`aria-label="Remove queued message ${place}"`);
    }
  });

  test("an idle thread offers Send next and drops the running note", () => {
    const html = renderBubbles(
      [queued("a", 1, { attachments: [{ name: "shot.png" }] })],
      null,
      false,
    );

    expect(html).toContain("Send next");
    expect(html).toContain("1 attachment<");
    expect(html).not.toContain("Steer now");
    expect(html).not.toContain("Runs after this turn");
  });

  test("marks the message being edited and offers cancel instead of actions", () => {
    const html = renderBubbles([queued("a", 1), queued("b", 2)], "a");

    expect(html.match(/data-editing=""/g)).toHaveLength(1);
    expect(html).toContain("Editing in composer");
    expect(html).toContain("Cancel");
    expect(html.match(/Steer now/g)).toHaveLength(1);
    expect(html).not.toContain('aria-label="Edit queued message 1"');
    expect(html).toContain('aria-label="Edit queued message 2"');
  });

  test("only disables actions for the busy message", () => {
    const html = renderBubbles([queued("a", 1), queued("b", 2)], null, true, "a");
    expect(html.match(/aria-busy="true"/g)).toHaveLength(1);
    expect(html.match(/ disabled=""/g)).toHaveLength(3);
  });

  test("preserves prompt whitespace and reveals controls for mouse, keyboard and touch", () => {
    const prompt = "fix\n  the bug";
    const html = renderBubbles([queued("a", 1, { prompt })]);
    expect(html).toContain(prompt);
    expect(html).toContain("line-clamp-5");
    expect(html).toContain("group-hover:opacity-100");
    expect(html).toContain("group-focus-within:opacity-100");
    expect(html).toContain("motion-reduce:transition-none");
    expect(html).toContain("[@media(hover:none)]:opacity-100");
  });
});
