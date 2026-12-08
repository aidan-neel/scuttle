import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { prefersSmooth, REDUCED_MOTION_QUERY } from "../../src/lib/motion.ts";

beforeAll(() => {
  GlobalRegistrator.register();
});

afterEach(() => {
  mock.restore();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

/** A live query, as a browser's `matchMedia` returns: `matches` follows the setting. */
class LiveQuery extends EventTarget {
  readonly onchange = null;
  readonly addListener = () => undefined;
  readonly removeListener = () => undefined;

  constructor(
    readonly media: string,
    private readonly state: { readonly reduced: boolean },
  ) {
    super();
  }

  get matches() {
    return this.state.reduced && this.media === REDUCED_MOTION_QUERY;
  }
}

const liveQuery = (state: { readonly reduced: boolean }) =>
  mock((query: string) => new LiveQuery(query, state));

describe("prefersSmooth", () => {
  test("asks the browser for its query once, however often it is called", () => {
    const matchMedia = liveQuery({ reduced: false });
    spyOn(window, "matchMedia").mockImplementation(matchMedia);

    for (let call = 0; call < 50; call += 1) expect(prefersSmooth()).toBe(true);

    expect(matchMedia).toHaveBeenCalledTimes(1);
  });

  test("follows the setting as it changes, through the same query", () => {
    const state = { reduced: false };
    spyOn(window, "matchMedia").mockImplementation(liveQuery(state));
    expect(prefersSmooth()).toBe(true);

    state.reduced = true;

    expect(prefersSmooth()).toBe(false);
  });

  test("asks again once matchMedia is replaced, as a test mock does", () => {
    spyOn(window, "matchMedia").mockImplementation(liveQuery({ reduced: false }));
    expect(prefersSmooth()).toBe(true);
    mock.restore();

    spyOn(window, "matchMedia").mockImplementation(liveQuery({ reduced: true }));

    expect(prefersSmooth()).toBe(false);
  });
});
