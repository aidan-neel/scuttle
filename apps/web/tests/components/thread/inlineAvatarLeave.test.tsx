import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import "../../support/happyDomAnimationCancel.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type AvatarModule = typeof import("../../../src/components/thread/InlineAvatar.tsx");
type HeightModule = typeof import("../../../src/lib/useMeasuredHeight.ts");

let client: ClientModule;
let motion: MotionModule;
let avatarModule: AvatarModule;
let heightModule: HeightModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  avatarModule = await import("../../../src/components/thread/InlineAvatar.tsx");
  heightModule = await import("../../../src/lib/useMeasuredHeight.ts");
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

describe("InlineAvatar", () => {
  test("a leaving face starts its fade out once while the reply keeps re-rendering", async () => {
    const { InlineAvatar } = avatarModule;
    const { FollowTravelContext } = heightModule;
    const opacity = motion.motionValue(1);
    let fadeStarts = 0;
    const landed = () => {
      fadeStarts += 1;
      return 0;
    };
    const Reply = ({ face, render }: { readonly face: boolean; readonly render: number }) => (
      <FollowTravelContext value={landed}>
        <InlineAvatar avatar={face ? <span data-face="" /> : null} opacity={opacity} />
        <span>{render}</span>
      </FollowTravelContext>
    );
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);

    await act(async () => root?.render(<Reply face render={0} />));
    await act(async () => root?.render(<Reply face={false} render={1} />));
    for (const render of [2, 3, 4]) {
      await act(async () => root?.render(<Reply face={false} render={render} />));
    }

    expect(container.querySelector("[data-inline-face]")).not.toBeNull();
    expect(fadeStarts).toBe(1);
  });
});
