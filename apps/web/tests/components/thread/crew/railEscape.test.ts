import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";

type RailFocusModule = typeof import("../../../../src/components/thread/crew/railFocus.ts");

let railFocus: RailFocusModule;

beforeAll(async () => {
  GlobalRegistrator.register();
  railFocus = await import("../../../../src/components/thread/crew/railFocus.ts");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

afterEach(() => {
  document.body.innerHTML = "";
});

const target = (overrides: Partial<Record<string, boolean>> = {}) => ({
  inRail: false,
  inComposer: false,
  editable: false,
  ownsEscape: false,
  ...overrides,
});

describe("railEscapeFor", () => {
  test("in the rail, Escape closes the rail at once", () => {
    expect(railFocus.railEscapeFor(target({ inRail: true, editable: true }))).toBe("close");
  });

  test("a menu, dialog, or other text field keeps its own Escape", () => {
    expect(railFocus.railEscapeFor(target({ ownsEscape: true }))).toBe("ignore");
    expect(railFocus.railEscapeFor(target({ editable: true }))).toBe("ignore");
  });

  test("the composer and the rest of the page let the question panel and composer go first", () => {
    expect(railFocus.railEscapeFor(target({ inComposer: true, editable: true }))).toBe(
      "after-others",
    );
    expect(railFocus.railEscapeFor(target())).toBe("after-others");
  });
});

const page = () => {
  document.body.innerHTML = `
    <aside data-crew-rail=""><button id="in-rail">Filter</button></aside>
    <section data-question-panel="" tabindex="-1" id="question"></section>
    <div data-composer-input="" contenteditable="true" id="composer"></div>
    <input id="title" />
  `;
  const el = (id: string) => {
    const found = document.getElementById(id);
    if (found === null) throw new Error(`missing #${id}`);
    return found;
  };
  return el;
};

const pressEscape = (on: Element) => {
  on.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
};

describe("railEscapeListener", () => {
  const listen = (claims: (event: KeyboardEvent) => boolean) => {
    let closed = 0;
    const onDocument = railFocus.railEscapeListener(() => closed++);
    const onWindow = (event: KeyboardEvent) => {
      if (claims(event)) event.preventDefault();
    };
    document.addEventListener("keydown", onDocument);
    window.addEventListener("keydown", onWindow);
    return {
      closed: () => closed,
      stop: () => {
        document.removeEventListener("keydown", onDocument);
        window.removeEventListener("keydown", onWindow);
      },
    };
  };

  test("an open question panel that takes Escape keeps the rail open", () => {
    const el = page();
    const rail = listen((event) => event.target === el("question"));
    pressEscape(el("question"));
    expect(rail.closed()).toBe(0);
    rail.stop();
  });

  test("the composer's own cancel keeps the rail open", () => {
    const el = page();
    const rail = listen(() => false);
    el("composer").addEventListener("keydown", (event) => event.preventDefault());
    pressEscape(el("composer"));
    expect(rail.closed()).toBe(0);
    rail.stop();
  });

  test("Escape in an empty composer that nothing else takes closes the rail", () => {
    const el = page();
    const rail = listen(() => false);
    pressEscape(el("composer"));
    expect(rail.closed()).toBe(1);
    rail.stop();
  });

  test("Escape in the rail closes it even while a question panel is open", () => {
    const el = page();
    const rail = listen((event) => !event.defaultPrevented);
    pressEscape(el("in-rail"));
    expect(rail.closed()).toBe(1);
    rail.stop();
  });

  test("Escape in another text field leaves the rail open", () => {
    const el = page();
    const rail = listen(() => false);
    pressEscape(el("title"));
    expect(rail.closed()).toBe(0);
    rail.stop();
  });
});

describe("handFocusOn", () => {
  test("moves focus to the next usable control, skipping inert ones", () => {
    document.body.innerHTML = `
      <ul id="scope">
        <li id="leaving"><button id="gone">Gone</button></li>
        <li inert><button>Covered</button></li>
        <li><button id="next">Next</button></li>
      </ul>`;
    const scope = document.getElementById("scope");
    const leaving = document.getElementById("leaving");
    if (scope === null || leaving === null) throw new Error("missing fixture");
    document.getElementById("gone")?.focus();
    railFocus.handFocusOn(leaving, scope);
    expect(document.activeElement?.id).toBe("next");
  });

  test("with nothing after it, moves focus to the closest usable control before it", () => {
    document.body.innerHTML = `
      <ul id="scope">
        <li><button id="before">Before</button></li>
        <li id="leaving"><button id="gone">Gone</button></li>
      </ul>`;
    const scope = document.getElementById("scope");
    const leaving = document.getElementById("leaving");
    if (scope === null || leaving === null) throw new Error("missing fixture");
    document.getElementById("gone")?.focus();
    railFocus.handFocusOn(leaving, scope);
    expect(document.activeElement?.id).toBe("before");
  });
});
