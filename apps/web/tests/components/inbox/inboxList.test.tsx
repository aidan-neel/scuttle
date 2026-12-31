import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import type { InboxEntry } from "../../../src/components/inbox/inboxModel.ts";
import { splitInbox } from "../../../src/components/inbox/inboxModel.ts";
import type { VerdictRequest } from "../../../src/components/inbox/runVerdict.ts";
import type { InboxVerdicts } from "../../../src/components/inbox/useInboxVerdicts.ts";
import {
  asksOf,
  askingThread,
  failedThread,
  inboxOf,
  makeAsk,
  minutesAgo,
} from "./inboxFixtures.ts";

let client: typeof import("react-dom/client");
let list: typeof import("../../../src/components/inbox/InboxList.tsx");
let cursor: typeof import("../../../src/components/inbox/useInboxCursor.ts");
let jump: typeof import("../../../src/components/inbox/needsYouJump.ts");
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  list = await import("../../../src/components/inbox/InboxList.tsx");
  cursor = await import("../../../src/components/inbox/useInboxCursor.ts");
  jump = await import("../../../src/components/inbox/needsYouJump.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const SAFE = makeAsk("safe", "bun install", { createdAt: minutesAgo(30) });
const RISKY = makeAsk("risky", "rm -rf dist", { createdAt: minutesAgo(20) });

const ENTRIES = splitInbox(
  inboxOf({
    threads: [askingThread(SAFE), askingThread(RISKY), failedThread("broken", "Exited")],
    asks: asksOf(SAFE, RISKY),
  }),
).priority;

type Given = readonly [id: string, request: VerdictRequest | { readonly kind: "snooze" }];

const mount = async () => {
  const given: Given[] = [];
  const emptied = mock(() => {});
  const opened: string[] = [];

  function Harness() {
    const [entries, setEntries] = useState<ReadonlyArray<InboxEntry>>(ENTRIES);
    const leave = (entry: InboxEntry) =>
      setEntries((current) => current.filter(({ id }) => id !== entry.id));
    const verdicts: InboxVerdicts = {
      busy: new Set(),
      errors: {},
      notice: null,
      isSettled: () => false,
      give: async (entry, request) => {
        given.push([entry.id, request]);
        leave(entry);
        return true;
      },
      snooze: (entry) => {
        given.push([entry.id, { kind: "snooze" }]);
        leave(entry);
      },
      undo: () => {},
    };
    return (
      <list.InboxList
        entries={entries}
        agents={[]}
        parents={new Map()}
        verdicts={verdicts}
        onOpen={(entry) => opened.push(entry.id)}
        onEmptied={emptied}
      />
    );
  }

  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<Harness />));
  await act(async () => row("ask:safe").focus());
  return { given, emptied, opened };
};

const row = (id: string) => {
  const found = document.querySelector<HTMLElement>(`[data-inbox-row="${id}"]`);
  if (found === null) throw new Error(`No row ${id}.`);
  return found;
};

const focusedRow = () =>
  document.activeElement?.closest<HTMLElement>("[data-inbox-row]")?.dataset["inboxRow"];

const press = (key: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
    );
  });

const settle = () =>
  act(async () => new Promise((resolve) => setTimeout(resolve, cursor.VERDICT_ARM_MS + 20)));

const button = (id: string, label: string) => {
  const found = [...row(id).querySelectorAll("button")].find((candidate) =>
    (candidate.getAttribute("aria-label") ?? candidate.textContent ?? "").startsWith(label),
  );
  if (found === undefined) throw new Error(`No ${label} button on ${id}.`);
  return found;
};

describe("InboxList keys", () => {
  test("J and K walk the rows and stop at the ends", async () => {
    await mount();

    await press("j");
    expect(focusedRow()).toBe("ask:risky");
    await press("j");
    await press("j");
    expect(focusedRow()).toBe("failed:broken");
    await press("k");
    expect(focusedRow()).toBe("ask:risky");
  });

  test("A allows, and focus follows to the next row", async () => {
    const { given } = await mount();
    await press("a");

    expect(given).toEqual([["ask:safe", { kind: "approve" }]]);
    expect(focusedRow()).toBe("ask:risky");
  });

  test("a second key right after a verdict cannot answer the row that slid in", async () => {
    const { given } = await mount();
    await press("a");
    await press("x");
    expect(given).toHaveLength(1);

    await settle();
    await press("x");
    expect(given[1]).toEqual(["ask:risky", { kind: "reject" }]);
  });

  test("a high-risk command takes two presses of A, and moving away disarms it", async () => {
    const { given } = await mount();
    await press("j");
    await press("a");
    expect(given).toEqual([]);
    expect(button("ask:risky", "Allow anyway")).toBeDefined();

    await press("k");
    await press("j");
    await press("a");
    expect(given).toEqual([]);
    await press("a");
    expect(given).toEqual([["ask:risky", { kind: "approve" }]]);
  });

  test("R retries a failed worker and does nothing on a request", async () => {
    const { given } = await mount();
    await press("r");
    expect(given).toEqual([]);

    await press("j");
    await press("j");
    await press("r");
    expect(given).toEqual([["failed:broken", { kind: "retry" }]]);
  });

  test("X rejects and H snoozes", async () => {
    const { given } = await mount();
    await press("x");
    await settle();
    await press("h");

    expect(given).toEqual([
      ["ask:safe", { kind: "reject" }],
      ["ask:risky", { kind: "snooze" }],
    ]);
  });

  test("E opens a reply, where verdict letters are only text", async () => {
    const { given } = await mount();
    await press("e");
    const field = row("ask:safe").querySelector("textarea");
    expect(document.activeElement).toBe(field);

    await press("x");
    expect(given).toEqual([]);

    await press("Escape");
    expect(focusedRow()).toBe("ask:safe");
    expect(row("ask:safe").querySelector("textarea")).toBeNull();
  });

  test("leaves chords to the app and opens a row on Enter", async () => {
    const { given, opened } = await mount();
    await press("a", { ctrlKey: true });
    expect(given).toEqual([]);
    await press("Enter");
    expect(opened).toEqual(["ask:safe"]);
  });

  test("hands focus back once the last row is answered", async () => {
    const { emptied } = await mount();
    await press("x");
    await settle();
    await press("x");
    await settle();
    expect(emptied).not.toHaveBeenCalled();
    await press("x");
    expect(emptied).toHaveBeenCalledTimes(1);
  });
});

describe("InboxList buttons", () => {
  test("every row has a labelled verdict and a snooze", async () => {
    await mount();
    for (const { id } of ENTRIES) {
      expect(row(id).querySelector('[aria-keyshortcuts="X"]')).not.toBeNull();
      expect(row(id).querySelector('[aria-keyshortcuts="H"]')).not.toBeNull();
    }
  });

  test("one click answers", async () => {
    const { given } = await mount();
    await act(async () => button("ask:safe", "Allow").click());
    expect(given).toEqual([["ask:safe", { kind: "approve" }]]);
  });
});

describe("jump to the next item", () => {
  const requestJump = () => act(async () => jump.requestNeedsYouJump());

  test("walks the rows and wraps to the first", async () => {
    await mount();
    await requestJump();
    expect(focusedRow()).toBe("ask:risky");
    await requestJump();
    await requestJump();
    expect(focusedRow()).toBe("ask:safe");
  });

  test("starts at the first row from anywhere else", async () => {
    await mount();
    await act(async () => row("ask:safe").blur());
    await requestJump();
    expect(focusedRow()).toBe("ask:safe");
  });
});
