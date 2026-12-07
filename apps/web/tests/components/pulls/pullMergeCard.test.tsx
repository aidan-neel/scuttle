import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { PrMergeInput } from "@scuttle/contracts";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { MergeFacts } from "../../../src/components/pulls/pullMergeState.ts";
import { makeEntry } from "../../support/pullRequestFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type CardModule = typeof import("../../../src/components/pulls/PullMergeCard.tsx");

const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

const merges: Array<PrMergeInput> = [];
let original: Record<string, unknown>;
let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let card: CardModule;
let root: Root | null = null;

beforeAll(async () => {
  original = { ...(await import(PLATFORM)) };
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(PLATFORM, () => ({
    ...original,
    getPlatformApi: async () => ({
      mergePr: async (input: PrMergeInput) => {
        merges.push(input);
        return { message: "Merged acme/electrobun#640 with rebase." };
      },
    }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  card = await import("../../../src/components/pulls/PullMergeCard.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  merges.length = 0;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(PLATFORM, () => original);
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const facts = (overrides: Partial<MergeFacts> = {}): MergeFacts => ({
  state: "open",
  isDraft: false,
  mergeable: "mergeable",
  failedChecks: 0,
  pendingChecks: 0,
  headSha: "abc1234567",
  baseBranch: "main",
  ...overrides,
});

const render = async (value: MergeFacts | null, onMerged = () => undefined) => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(<card.PullMergeCard entry={makeEntry(640)} facts={value} onMerged={onMerged} />);
  });
  return host;
};

const buttonNamed = (host: HTMLElement, text: string) => {
  const found = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  if (found === undefined) throw new Error(`No button with text "${text}".`);
  return found;
};

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

describe("PullMergeCard", () => {
  test("enables the merge button for a mergeable pull request", async () => {
    const host = await render(facts());

    expect(host.textContent).toContain("Ready to merge");
    expect(buttonNamed(host, "Squash and merge").disabled).toBe(false);
  });

  test("disables merging and says why when checks fail", async () => {
    const host = await render(facts({ failedChecks: 1 }));

    expect(host.textContent).toContain("1 check is failing. Fix them before merging.");
    expect(buttonNamed(host, "Squash and merge").disabled).toBe(true);
  });

  test("disables merging and says why when the branch conflicts", async () => {
    const host = await render(facts({ mergeable: "conflicting" }));

    expect(host.textContent).toContain("Resolve the conflicts with main before merging.");
    expect(buttonNamed(host, "Squash and merge").disabled).toBe(true);
    expect(host.querySelector("[data-merge-state]")?.getAttribute("data-merge-state")).toBe(
      "blocked",
    );
  });

  test("asks to confirm, then merges pinned to the head with the chosen method", async () => {
    let merged = 0;
    const host = await render(facts(), () => {
      merged += 1;
    });
    const rebase = [...host.querySelectorAll<HTMLElement>("[role=radio]")].find(
      (radio) => radio.textContent === "Rebase",
    );
    await act(async () => rebase?.click());
    await act(async () => buttonNamed(host, "Rebase and merge").click());
    expect(merges).toEqual([]);

    await act(async () => buttonNamed(host, "Confirm rebase and merge").click());
    await settle();

    expect(merges).toEqual([
      {
        projectId: makeEntry(640).projectId,
        url: "https://github.com/acme/electrobun/pull/640",
        expectedHeadSha: "abc1234567",
        method: "rebase",
      },
    ]);
    expect(merged).toBe(1);
    expect(host.textContent).toContain("Merged acme/electrobun#640 with rebase.");
  });

  test("turns on auto-merge while checks are still running", async () => {
    const host = await render(facts({ pendingChecks: 3 }));
    await act(async () => buttonNamed(host, "Merge when ready").click());
    await act(async () => buttonNamed(host, "Confirm merge when ready").click());
    await settle();

    expect(merges[0]).toMatchObject({ auto: true, method: "squash" });
  });
});
