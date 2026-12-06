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
  finishRename: mock<ThreadRowActions["finishRename"]>(),
});

const NOW_ISO = new Date().toISOString();

const render = (
  thread: Thread,
  flags: { selected?: boolean; unread?: boolean; renaming?: boolean } = {},
) =>
  renderToStaticMarkup(
    <ThreadRow
      thread={thread}
      selected={flags.selected ?? false}
      unread={flags.unread ?? false}
      renaming={flags.renaming ?? false}
      workerCount={0}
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

  test("renders the title, age and quick actions on a single line", () => {
    const markup = render(makeThread("a", { title: "Add rate limits", updatedAt: NOW_ISO }));

    expect(markup).toContain(">Add rate limits</span>");
    expect(markup).toContain(">now</span>");
    expect(markup).toContain('aria-label="Settle Add rate limits"');
    expect(markup).toContain('aria-label="Add rate limits options"');
    expect(markup).not.toContain("Scuttle");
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
    const titleOpensRow =
      /pointer-events-none relative flex [^"]*"><span class="min-w-0 flex-1 truncate [^"]*"$/;

    for (const status of statuses) {
      const thread = makeThread("a", { title, status });

      for (const flags of [{}, { unread: true }, { selected: true }]) {
        const [leading] = splitAtTitle(render(thread, flags), title);
        expect(leading).toMatch(titleOpensRow);
      }
    }
  });

  test("renders the rename field first with any cue after it", () => {
    const idle = render(makeThread("a", { title: "Add rate limits" }), { renaming: true });
    const running = render(
      makeThread("b", {
        title: "Add rate limits",
        status: { kind: "running", startedAt: NOW_ISO, phase: "working" },
      }),
      { renaming: true },
    );

    expect(idle).not.toContain("<svg");
    expect(idle).not.toContain('role="img"');
    expect(running.indexOf('aria-label="Thread title"')).toBeLessThan(
      running.indexOf('aria-label="Running"'),
    );
  });

  test("shows the unread dot and a stronger title only when unread", () => {
    const thread = makeThread("a");

    expect(render(thread, { unread: true })).toContain('aria-label="Unread"');
    expect(render(thread, { unread: true })).toContain("font-semibold");
    expect(render(thread)).not.toContain('aria-label="Unread"');
    expect(render(thread)).not.toContain("font-semibold");
  });

  test("swaps the title for a single-line title field while renaming", () => {
    const markup = render(makeThread("a", { title: "Add rate limits" }), { renaming: true });

    expect(markup).toContain('aria-label="Thread title"');
    expect(markup).toContain('value="Add rate limits"');
    expect(markup).toContain('maxLength="72"');
    expect(markup).toContain("h-9");
    expect(markup).not.toContain('aria-label="Settle Add rate limits"');
    expect(markup).not.toContain('aria-label="Add rate limits options"');
  });

  test("marks the selected row as current", () => {
    expect(render(makeThread("a"), { selected: true })).toContain('aria-current="true"');
    expect(render(makeThread("a"))).toContain('aria-current="false"');
  });
});

describe("threadMenuEntries", () => {
  test("offers Settle for a thread that is not working", () => {
    const entries = threadMenuEntries(makeThread("a"), makeActions(), 0);

    expect(labels(entries)).toEqual([
      "Open thread",
      "Rename thread",
      "Copy title",
      "Settle thread",
      "Delete thread",
    ]);
  });

  test("offers Stop instead of Settle while a turn is running or waiting on input", () => {
    const running = makeThread("a", {
      status: { kind: "running", startedAt: NOW_ISO, phase: "working" },
    });
    const waiting = makeThread("b", {
      status: { kind: "needs-input", approvalId: ApprovalId.make("ap-1") },
    });

    for (const thread of [running, waiting]) {
      const entries = labels(threadMenuEntries(thread, makeActions(), 0));
      expect(entries).toContain("Stop turn");
      expect(entries).not.toContain("Settle thread");
    }
  });

  test("routes each entry to the matching row action", () => {
    const thread = makeThread("a");
    const actions = makeActions();

    for (const entry of threadMenuEntries(thread, actions, 2)) {
      if (entry.kind === "item" && entry.id !== "copy-title") entry.onSelect();
    }

    expect(actions.open).toHaveBeenCalledWith(thread.id);
    expect(actions.settle).toHaveBeenCalledWith(thread);
    expect(actions.remove).toHaveBeenCalledWith(thread);
    expect(actions.rename).toHaveBeenCalledWith(thread);
    expect(actions.openWorkers).toHaveBeenCalledWith(thread);
    expect(actions.stop).not.toHaveBeenCalled();
  });

  test("offers Workers with its count only when the thread has delegated workers", () => {
    const entries = threadMenuEntries(makeThread("a"), makeActions(), 3);
    const workers = entries.find((entry) => entry.kind === "item" && entry.id === "workers");

    expect(labels(entries)).toEqual([
      "Open thread",
      "Workers",
      "Rename thread",
      "Copy title",
      "Settle thread",
      "Delete thread",
    ]);
    expect(workers?.kind === "item" ? workers.detail : null).toBe("3");
  });
});
