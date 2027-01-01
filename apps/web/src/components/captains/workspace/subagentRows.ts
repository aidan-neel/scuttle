import type { ProviderKind, SubagentRun } from "@scuttle/contracts";

/** A run does not say which harness it uses, so the caller adds it. Null while it is unknown. */
export interface SubagentItem {
  readonly run: SubagentRun;
  readonly provider: ProviderKind | null;
}

/** What one 40px indent column draws: a passing line, an elbow, or nothing. */
export type TreeGuide = "through" | "branch" | "last" | "blank";

export interface SubagentRow {
  readonly item: SubagentItem;
  readonly guides: ReadonlyArray<TreeGuide>;
  readonly level: number;
  readonly position: number;
  readonly setSize: number;
}

const byPath = (a: SubagentItem, b: SubagentItem) =>
  a.run.dottedPath.localeCompare(b.run.dottedPath, "en", { numeric: true });

export const subagentRows = (items: ReadonlyArray<SubagentItem>): ReadonlyArray<SubagentRow> => {
  const threads = new Set(items.map(({ run }) => run.childThreadId));
  const sorted = items.toSorted(byPath);

  const rowsFor = (
    siblings: ReadonlyArray<SubagentItem>,
    level: number,
    carried: ReadonlyArray<TreeGuide>,
  ): ReadonlyArray<SubagentRow> =>
    siblings.flatMap((item, index) => {
      const last = index === siblings.length - 1;
      const children = sorted.filter(
        ({ run }) => run.parentThreadId === item.run.childThreadId && run.id !== item.run.id,
      );
      const guides =
        level === 1 ? carried : [...carried, last ? ("last" as const) : ("branch" as const)];
      const passed =
        level === 1 ? carried : [...carried, last ? ("blank" as const) : ("through" as const)];
      return [
        { item, guides, level, position: index + 1, setSize: siblings.length },
        ...rowsFor(children, level + 1, passed),
      ];
    });

  return rowsFor(
    sorted.filter(({ run }) => !threads.has(run.parentThreadId)),
    1,
    [],
  );
};
