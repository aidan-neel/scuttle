import { describe, expect, mock, test } from "bun:test";
import type { Thread } from "@scuttle/contracts";
import { ApprovalId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { ThreadRow } from "../../../src/components/shell/ThreadRow.tsx";
import {
  type ThreadRowActions,
  threadMenuEntries,
} from "../../../src/components/shell/ThreadRowMenu.tsx";
import { makeThread } from "../../support/workspaceFixtures.ts";

const makeActions = () => ({
  open: mock<ThreadRowActions["open"]>(),
  settle: mock<ThreadRowActions["settle"]>(),
  stop: mock<ThreadRowActions["stop"]>(),
  remove: mock<ThreadRowActions["remove"]>(),
  rename: mock<ThreadRowActions["rename"]>(),
  openWorkers: mock<ThreadRowActions["openWorkers"]>(),
  moveEnvironment: mock<ThreadRowActions["moveEnvironment"]>(),
  promoteToBot: mock<ThreadRowActions["promoteToBot"]>(),
  organize: mock<ThreadRowActions["organize"]>(),
  snooze: mock<ThreadRowActions["snooze"]>(),
});

const NOW_ISO = new Date().toISOString();

const render = (thread: Thread, flags: { selected?: boolean; unread?: boolean } = {}) =>
  renderToStaticMarkup(
    <ThreadRow
      thread={thread}
      selected={flags.selected ?? false}
      unread={flags.unread ?? false}
      workerCount={0}
      promotable
      actions={makeActions()}
    />,
  );

const splitAtTitle = (markup: string, title: string) => {
  const [leading = "", trailing = ""] = markup.split(`>${title}</span>`);

  return [leading, trailing] as const;
};

const labels = (entries: ReturnType<typeof threadMenuEntries>) =>
  entries.flatMap((entry) => (entry.kind === "item" ? [entry.label] : []));

describe("ThreadRow", () => {
  test("puts the row's open button in the WebKit Tab order with a focus ring", () => {
    const markup = render(makeThread("a", { title: "Add rate limits" }));
    const open = markup.match(/<button[^>]*aria-label="Add rate limits"[^>]*>/)?.[0] ?? "";

    expect(open).toContain('tabindex="0"');
    expect(open).toContain("focus-visible:shadow-(--shadow-focus)");
  });

  test("renders the title, age and quick actions on one line", () => {
    const markup = render(makeThread("a", { title: "Add rate limits", updatedAt: NOW_ISO }));

    expect(markup).toContain(">Add rate limits</span>");
    expect(markup).toContain(">now</span>");
    expect(markup).toContain('aria-label="Settle Add rate limits"');
    expect(markup).toContain('aria-label="Add rate limits options"');
    expect(markup).toContain('title="Scuttle"');
  });

  test("places a labeled cue after the title for running, waiting, failed and finished threads", () => {
    const running = makeThread("a", {
      status: { kind: "running", startedAt: NOW_ISO, phase: "working" },
    });
    const waiting = makeThread("b", {
      status: { kind: "needs-input", approvalId: ApprovalId.make("ap-1") },
    });
    const failed = makeThread("c", { status: { kind: "error", message: "Provider failed" } });
    const finished = makeThread("d");
    const cases = [
      { thread: running, unread: false, label: "Running" },
      { thread: waiting, unread: false, label: "Needs input" },
      { thread: failed, unread: false, label: "Error" },
      { thread: finished, unread: true, label: "Finished" },
    ];

    for (const { thread, unread, label } of cases) {
      const [leading, trailing] = splitAtTitle(render(thread, { unread }), thread.title);
      expect(leading).not.toContain(`aria-label="${label}"`);
      expect(trailing).toContain(`aria-label="${label}"`);
    }
  });

  test("starts every title at the same left edge whatever the status or selection", () => {
    const title = "Add rate limits";
    const statuses: Thread["status"][] = [
      { kind: "idle" },
      { kind: "running", startedAt: NOW_ISO, phase: "working" },
      { kind: "needs-input", approvalId: ApprovalId.make("ap-1") },
      { kind: "error", message: "Provider failed" },
    ];
    const leadings = new Set<string>();

    for (const status of statuses) {
      const thread = makeThread("a", { title, status });

      for (const flags of [{}, { unread: true }, { selected: true }]) {
        const [leading] = splitAtTitle(render(thread, flags), title);
        const mark = leading.slice(leading.indexOf("pointer-events-none relative flex"));
        leadings.add(mark.replace(/text-fg(-secondary)?"$/, '"'));
      }
    }
    expect(leadings.size).toBe(1);
  });

  test("shows a single finished dot and a brighter title only when unread", () => {
    const thread = makeThread("a");

    expect(render(thread, { unread: true })).toContain('aria-label="Finished"');
    expect(render(thread, { unread: true })).toContain('text-label text-fg"');
    expect(render(thread)).not.toContain('aria-label="Finished"');
    expect(render(thread)).toContain('text-label text-fg-secondary"');
  });

  test("gives the age's place to a cue", () => {
    const failed = makeThread("a", { status: { kind: "error", message: "Provider failed" } });

    expect(render(makeThread("a"))).toContain("data-thread-age");
    expect(render(failed)).not.toContain("data-thread-age");
    expect(render(makeThread("a"), { unread: true })).not.toContain("data-thread-age");
  });

  test("marks the selected row as current", () => {
    expect(render(makeThread("a"), { selected: true })).toContain('aria-current="true"');
    expect(render(makeThread("a"))).toContain('aria-current="false"');
  });
});

describe("threadMenuEntries", () => {
  test("flips each triage entry to its undo once the thread is pinned, snoozed, unread and archived", () => {
    const thread = makeThread("a", {
      pinnedAt: NOW_ISO,
      snoozedUntil: NOW_ISO,
      unreadAt: NOW_ISO,
      archivedAt: NOW_ISO,
    });
    const actions = makeActions();
    const entries = threadMenuEntries(thread, actions, 0, false);

    expect(labels(entries)).toEqual(
      expect.arrayContaining(["Unpin thread", "Unsnooze", "Mark as read", "Unarchive"]),
    );
    for (const entry of entries) {
      if (
        entry.kind === "item" &&
        ["unpin", "unsnooze", "mark-read", "unarchive"].includes(entry.id)
      ) {
        entry.onSelect();
      }
    }
    expect(actions.organize.mock.calls.map(([, input]) => input.action)).toEqual([
      "unpin",
      "unsnooze",
      "mark_read",
      "unarchive",
    ]);
  });

  test("offers Settle for a thread that is not working", () => {
    const entries = threadMenuEntries(makeThread("a"), makeActions(), 0, false);

    expect(labels(entries)).toEqual([
      "Open thread",
      "Pin thread",
      "Snooze…",
      "Mark as unread",
      "Archive",
      "Rename thread",
      "Copy title",
      "Move to another machine…",
      "Settle thread",
      "Delete thread",
    ]);
  });

  test("offers Stop instead of Settle, and still a move, while a turn is running or waiting on input", () => {
    const running = makeThread("a", {
      status: { kind: "running", startedAt: NOW_ISO, phase: "working" },
    });
    const waiting = makeThread("b", {
      status: { kind: "needs-input", approvalId: ApprovalId.make("ap-1") },
    });

    for (const thread of [running, waiting]) {
      const entries = threadMenuEntries(thread, makeActions(), 0, false);
      const move = entries.find((entry) => entry.id === "move-environment");
      expect(labels(entries)).toContain("Stop turn");
      expect(labels(entries)).not.toContain("Settle thread");
      expect(move?.kind === "item" && move.disabled === true).toBe(false);
    }
  });

  test("routes each entry to the matching row action", () => {
    const thread = makeThread("a");
    const actions = makeActions();

    for (const entry of threadMenuEntries(thread, actions, 2, true)) {
      if (entry.kind === "item" && entry.id !== "copy-title") entry.onSelect();
    }

    expect(actions.open).toHaveBeenCalledWith(thread.id);
    expect(actions.settle).toHaveBeenCalledWith(thread);
    expect(actions.remove).toHaveBeenCalledWith(thread);
    expect(actions.rename).toHaveBeenCalledWith(thread);
    expect(actions.openWorkers).toHaveBeenCalledWith(thread);
    expect(actions.moveEnvironment).toHaveBeenCalledWith(thread);
    expect(actions.promoteToBot).toHaveBeenCalledWith(thread);
    expect(actions.organize).toHaveBeenCalledWith(thread, { action: "pin" });
    expect(actions.organize).toHaveBeenCalledWith(thread, { action: "mark_unread" });
    expect(actions.organize).toHaveBeenCalledWith(thread, { action: "archive" });
    expect(actions.snooze).toHaveBeenCalledWith(thread);
    expect(actions.stop).not.toHaveBeenCalled();
  });

  test("offers Workers with its count only when the thread has delegated workers", () => {
    const entries = threadMenuEntries(makeThread("a"), makeActions(), 3, false);
    const workers = entries.find((entry) => entry.kind === "item" && entry.id === "workers");

    expect(labels(entries)).toEqual([
      "Open thread",
      "Workers",
      "Pin thread",
      "Snooze…",
      "Mark as unread",
      "Archive",
      "Rename thread",
      "Copy title",
      "Move to another machine…",
      "Settle thread",
      "Delete thread",
    ]);
    expect(workers?.kind === "item" ? workers.detail : null).toBe("3");
  });
});

describe("Promote to agent menu entry", () => {
  const promote = (thread: Thread, promotable: boolean, actions = makeActions()) =>
    threadMenuEntries(thread, actions, 0, promotable).find(
      (entry) => entry.id === "promote-to-bot",
    );

  test("sits after Move to another machine for a plain thread", () => {
    const entries = threadMenuEntries(makeThread("a"), makeActions(), 0, true);

    expect(labels(entries)).toContain("Promote to agent…");
    expect(labels(entries).indexOf("Promote to agent…")).toBe(
      labels(entries).indexOf("Move to another machine…") + 1,
    );
  });

  test("is hidden when the thread is a Bot's home or a delegated worker", () => {
    expect(promote(makeThread("a"), false)).toBeUndefined();
  });

  test("is disabled with a Running note while a turn works", () => {
    const running = makeThread("a", {
      status: { kind: "running", startedAt: NOW_ISO, phase: "working" },
    });
    const entry = promote(running, true);

    expect(entry?.kind === "item" && entry.disabled === true).toBe(true);
    expect(entry?.kind === "item" && entry.detail).toBe("Running");
  });

  test("is disabled while a question is open, even after its turn ended", () => {
    const asking = makeThread("a", {
      status: { kind: "needs-input", approvalId: ApprovalId.make("q1"), turnEnded: true },
    });
    const entry = promote(asking, true);

    expect(entry?.kind === "item" && entry.disabled === true).toBe(true);
    expect(entry?.kind === "item" && entry.detail).toBe("Waiting for you");
  });

  test("opens the promote dialog for its thread", () => {
    const thread = makeThread("a");
    const actions = makeActions();
    const entry = promote(thread, true, actions);

    if (entry?.kind === "item") entry.onSelect();

    expect(actions.promoteToBot).toHaveBeenCalledWith(thread);
  });
});
