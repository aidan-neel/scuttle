import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { innermostOf, outermostOf } from "../../../../src/components/thread/crew/nesting.ts";

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

/** `<section#a><div#b><p#c/></div><p#d/></section><p#e/>`, plus a stray `span#f` inside `c`. */
const tree = () => {
  const root = document.createElement("div");
  root.innerHTML =
    '<section id="a"><div id="b"><p id="c"><span id="f"></span></p></div><p id="d"></p></section><p id="e"></p>';
  const byId = (id: string) => {
    const el = root.querySelector<HTMLElement>(`#${id}`);
    if (el === null) throw new Error(`No #${id} in the tree`);
    return el;
  };
  return byId;
};

const ids = (els: ReadonlyArray<HTMLElement>) => els.map((el) => el.id);

describe("innermostOf", () => {
  test("keeps only the elements that hold none of the others, in their order", () => {
    const byId = tree();
    const found = ["a", "b", "c", "d", "e"].map(byId);

    expect(ids(innermostOf(found))).toEqual(["c", "d", "e"]);
  });

  test("ignores elements outside the list when judging nesting", () => {
    const byId = tree();

    expect(ids(innermostOf(["a", "f"].map(byId)))).toEqual(["f"]);
    expect(ids(innermostOf(["b", "d"].map(byId)))).toEqual(["b", "d"]);
  });
});

describe("outermostOf", () => {
  test("keeps only the elements inside none of the others, in their order", () => {
    const byId = tree();
    const found = ["b", "c", "d", "e", "f"].map(byId);

    expect(ids(outermostOf(found))).toEqual(["b", "d", "e"]);
  });

  test("scales to a long flat list without comparing every pair", () => {
    const root = document.createElement("div");
    const found = Array.from({ length: 5_000 }, () => {
      const row = document.createElement("p");
      root.append(row);
      return row;
    });
    const contains = Element.prototype.contains;
    let calls = 0;
    Element.prototype.contains = function (this: Element, other: Node | null) {
      calls += 1;
      return contains.call(this, other);
    };

    try {
      expect(innermostOf(found)).toHaveLength(5_000);
      expect(outermostOf(found)).toHaveLength(5_000);
    } finally {
      Element.prototype.contains = contains;
    }
    expect(calls).toBe(0);
  });
});
