import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import "../../support/happyDomAnimationCancel.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type CardModule = typeof import("../../../src/components/thread/ApprovalCard.tsx");
type HeightModule = typeof import("../../../src/lib/useMeasuredHeight.ts");

const CARD_HEIGHT_PX = 160;

let client: ClientModule;
let motion: MotionModule;
let cardModule: CardModule;
let heightModule: HeightModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  cardModule = await import("../../../src/components/thread/ApprovalCard.tsx");
  heightModule = await import("../../../src/lib/useMeasuredHeight.ts");
});

afterEach(async () => {
  mock.restore();
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

describe("CardReveal", () => {
  test("a leaving card starts closing once while its list keeps re-rendering", async () => {
    const { AnimatePresence } = motion;
    const { CardReveal } = cardModule;
    const { HoldEndContext } = heightModule;
    spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 0, 400, CARD_HEIGHT_PX),
    );
    let holds = 0;
    const holdEnd = () => {
      holds += 1;
      return () => undefined;
    };
    const List = ({ shown, render }: { readonly shown: boolean; readonly render: number }) => (
      <HoldEndContext value={holdEnd}>
        <AnimatePresence initial={false}>
          {shown && (
            <CardReveal key="card" inner="pb-3">
              <p>Pick a fixture</p>
            </CardReveal>
          )}
        </AnimatePresence>
        <span>{render}</span>
      </HoldEndContext>
    );
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);

    await act(async () => root?.render(<List shown render={0} />));
    await act(async () => root?.render(<List shown={false} render={1} />));
    for (const render of [2, 3, 4]) {
      await act(async () => root?.render(<List shown={false} render={render} />));
    }

    expect(container.querySelector("[data-leaving]")).not.toBeNull();
    expect(holds).toBe(1);
  });
});
