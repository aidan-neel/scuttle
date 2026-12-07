import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ThreadCheckpoint } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { diffBlocks, TurnDiffStat } from "../../../src/components/thread/TurnDiffStat.tsx";

beforeAll(() => GlobalRegistrator.register());

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const kinds = (insertions: number, deletions: number) =>
  diffBlocks(insertions, deletions).map((block) => block.kind);

const checkpoint = (insertions: number, deletions: number, filesChanged: number) =>
  ({
    id: "cp-1",
    threadId: ThreadId.make("thread-1"),
    ordinal: 1,
    ref: "refs/scuttle/cp-1",
    commitOid: "oid-1",
    filesChanged,
    insertions,
    deletions,
    createdAt: "2026-12-07T00:00:00.000Z",
  }) satisfies ThreadCheckpoint;

const render = (insertions: number, deletions: number, filesChanged: number) => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <TurnDiffStat checkpoint={checkpoint(insertions, deletions, filesChanged)} />,
  );
  return host;
};

describe("diffBlocks", () => {
  test("splits five blocks by the share of inserted lines", () => {
    expect(kinds(48, 12)).toEqual(["add", "add", "add", "add", "remove"]);
    expect(kinds(142, 0)).toEqual(["add", "add", "add", "add", "add"]);
    expect(kinds(0, 30)).toEqual(["remove", "remove", "remove", "remove", "remove"]);
  });

  test("keeps one block for a small side that would round away", () => {
    expect(kinds(6, 94)).toEqual(["add", "remove", "remove", "remove", "remove"]);
    expect(kinds(97, 3)).toEqual(["add", "add", "add", "add", "remove"]);
  });

  test("shows neutral blocks when no lines changed", () => {
    expect(kinds(0, 0)).toEqual(["none", "none", "none", "none", "none"]);
  });

  test("gives every block a stable slot", () => {
    expect(diffBlocks(48, 12).map((block) => block.slot)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe("TurnDiffStat", () => {
  test("shows the counts, five blocks, and the file count", () => {
    const host = render(48, 12, 3);
    expect(host.textContent).toBe("+48−123 files");
    expect(host.querySelectorAll("[data-diff-block]")).toHaveLength(5);
    expect(host.querySelectorAll('[data-diff-block="remove"]')).toHaveLength(1);
  });

  test("mutes a zero side and keeps the changed side vivid", () => {
    const host = render(142, 0, 1);
    const [added, removed] = [...host.querySelectorAll(".font-mono > span")];
    expect(added?.className).toContain("text-(--diff-stat-add)");
    expect(removed?.textContent).toBe("−0");
    expect(removed?.className).toContain("text-fg-faint");
    expect(host.textContent).toContain("1 file");
  });

  test("is a raised 28px pill", () => {
    const pill = render(6, 94, 5).firstElementChild;
    for (const name of ["h-7", "rounded-full", "shadow-raised", "px-2.5"]) {
      expect(pill?.classList.contains(name)).toBe(true);
    }
  });
});
