import { describe, expect, test } from "bun:test";
import { ProjectId } from "@scuttle/shared/ids";
import { shownProjects } from "../../../src/components/shell/projectListModel.ts";

const projects = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: ProjectId.make(`p${index + 1}`),
    isScratch: false,
  }));

const ids = (list: ReadonlyArray<{ readonly id: string }>) => list.map(({ id }) => id);

const folded = { selectedId: null, expanded: false };

describe("shownProjects", () => {
  test("lists the scratch project last", () => {
    const list = [{ id: ProjectId.make("scratch"), isScratch: true }, ...projects(2)];
    expect(ids(shownProjects(list, folded).shown)).toEqual(["p1", "p2", "scratch"]);
  });

  test("shows a list that is one row too long rather than folding a single row", () => {
    const { shown, foldable } = shownProjects(projects(7), folded);
    expect(shown).toHaveLength(7);
    expect(foldable).toBe(0);
  });

  test("folds a long list to the first six", () => {
    const { shown, foldable } = shownProjects(projects(9), folded);
    expect(ids(shown)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
    expect(foldable).toBe(3);
  });

  test("keeps the selected project visible while folded", () => {
    const { shown, foldable } = shownProjects(projects(9), { selectedId: "p8", expanded: false });
    expect(ids(shown)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6", "p8"]);
    expect(foldable).toBe(2);
  });

  test("shows every project when expanded and can still fold", () => {
    const { shown, foldable } = shownProjects(projects(9), { selectedId: null, expanded: true });
    expect(shown).toHaveLength(9);
    expect(foldable).toBe(3);
  });
});
