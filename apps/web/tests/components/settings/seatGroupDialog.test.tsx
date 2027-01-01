import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ModelSelection, ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
type ClientModule = typeof import("react-dom/client");
type RowModule = typeof import("../../../src/components/settings/modelStack/SeatGroupRow.tsx");

const PROVIDER: ProviderSnapshot = {
  id: ProviderId.make("claude"),
  kind: "claude",
  name: "Claude",
  enabled: true,
  status: "ready",
  binaryPath: "",
  launchArgs: "",
  models: [
    {
      slug: "claude-opus-5-5",
      name: "Opus 5.5",
      isDefault: true,
      efforts: ["low", "high"],
      defaultEffort: "high",
    },
    { slug: "claude-haiku-5-5", name: "Haiku 5.5", efforts: ["low", "high"], defaultEffort: "low" },
  ],
  checkedAt: "2026-12-03T00:00:00.000Z",
};

const seat = (model: string, effort: "low" | "high"): ModelSelection => ({
  providerId: PROVIDER.id,
  providerKind: "claude",
  model,
  effort,
});
const OPUS = seat("claude-opus-5-5", "high");
const HAIKU = seat("claude-haiku-5-5", "low");

let client: ClientModule;
let rowModule: RowModule;
let motion: typeof import("motion/react");
let root: Root | null = null;

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
let isoLayoutEffect: Record<string, unknown>;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  rowModule = await import("../../../src/components/settings/modelStack/SeatGroupRow.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const render = async (initial: ReadonlyArray<ModelSelection>, overridden = true) => {
  const saves: Array<ReadonlyArray<ModelSelection>> = [];
  let resets = 0;
  const { SeatGroupRow } = rowModule;
  function Harness() {
    const [seats, setSeats] = useState(initial);
    return (
      <SeatGroupRow
        group="panel"
        title="Review"
        description="2 to 6 distinct models"
        seats={seats}
        source={seats.length ? "global" : null}
        scopeKind="global"
        projectName={undefined}
        overridden={overridden}
        providers={[PROVIDER]}
        fallbackSelection={OPUS}
        onChange={(next) => {
          saves.push(next);
          setSeats(next);
        }}
        onReset={() => {
          resets += 1;
          setSeats([]);
        }}
      />
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Harness />));
  return { container, saves, resets: () => resets };
};

const button = (label: string) =>
  Array.from(document.body.querySelectorAll("button")).find(
    (item) => item.getAttribute("aria-label") === label || item.textContent?.trim() === label,
  );

const click = async (label: string) => {
  const target = button(label);
  expect(target).toBeDefined();
  await act(async () => target?.click());
};

const dialog = () => document.body.querySelector<HTMLElement>("[role='dialog']");
const seatNames = () =>
  Array.from(dialog()?.querySelectorAll("li") ?? []).map((item) =>
    item.textContent?.includes("Haiku") ? "haiku" : "opus",
  );

describe("SeatGroupRow", () => {
  test("edits seats in a modal and saves the reordered draft", async () => {
    const { container, saves } = await render([OPUS, HAIKU]);
    expect(dialog()).toBeNull();
    expect(container.querySelectorAll("li")).toHaveLength(2);

    await click("Edit Review");
    expect(dialog()?.textContent).toContain("Review seats");
    expect(seatNames()).toEqual(["opus", "haiku"]);

    await click("Move seat 2 up");
    expect(seatNames()).toEqual(["haiku", "opus"]);
    await click("Save");

    expect(saves).toEqual([[HAIKU, OPUS]]);
    expect(dialog()).toBeNull();
  });

  test("blocks saving an invalid group and discards the draft on cancel", async () => {
    const { saves } = await render([OPUS, HAIKU]);
    await click("Edit Review");
    await click("Remove seat 2");

    expect(dialog()?.querySelector("[role='alert']")?.textContent).toBe("Choose 2 to 6 models.");
    expect(button("Save")?.disabled).toBe(true);

    await click("Add seat");
    expect(dialog()?.querySelector("[role='alert']")?.textContent).toBe(
      "Choose a different model for each seat.",
    );

    await click("Cancel");
    expect(dialog()).toBeNull();
    expect(saves).toEqual([]);
    await click("Edit Review");
    expect(seatNames()).toEqual(["opus", "haiku"]);
  });

  test("clears the override from the dialog", async () => {
    const { resets, container } = await render([OPUS, HAIKU]);
    await click("Edit Review");
    await click("Clear group");
    expect(resets()).toBe(1);
    expect(dialog()).toBeNull();
    expect(button("Set up Review")).toBeDefined();
    expect(container.querySelectorAll("li")).toHaveLength(0);
  });
});
