import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { EMPTY_SCOPED_MODEL_TIERS, resolveEffectiveModelTiers } from "@scuttle/contracts";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
type ClientModule = typeof import("react-dom/client");
type GateModule = typeof import("../../../src/components/settings/ModelStackGate.tsx");
type SizesModule = typeof import("../../../src/components/settings/TaskRoles.tsx");

let client: ClientModule;
let gate: GateModule;
let sizes: SizesModule;
let root: Root | null = null;

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/switch", import.meta.dir),
);
let isoLayoutEffect: Record<string, unknown>;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  gate = await import("../../../src/components/settings/ModelStackGate.tsx");
  sizes = await import("../../../src/components/settings/TaskRoles.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const render = async () => {
  const toggles: boolean[] = [];
  const { ModelStackGate } = gate;
  const { TaskRoles } = sizes;
  function Harness() {
    const [enabled, setEnabled] = useState(EMPTY_SCOPED_MODEL_TIERS.enabled);
    return (
      <ModelStackGate
        enabled={enabled}
        onEnabledChange={(next) => {
          toggles.push(next);
          setEnabled(next);
        }}
        error={null}
      >
        <TaskRoles
          providers={[]}
          layer={{}}
          resolved={resolveEffectiveModelTiers({ ...EMPTY_SCOPED_MODEL_TIERS, enabled })}
          scopeKind="global"
          projectName={undefined}
          onChange={() => undefined}
        />
      </ModelStackGate>
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Harness />));
  return { container, toggles };
};

const toggle = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[role="switch"][aria-label="Enable model stack"]');

describe("ModelStackGate", () => {
  test("starts off and hides the size pickers", async () => {
    const { container } = await render();
    expect(toggle(container)?.getAttribute("aria-checked")).toBe("false");
    expect(container.textContent).toContain("When off, agents use their selected model");
    expect(container.textContent).not.toContain("Medium");
  });

  test("shows the size pickers once the user opts in", async () => {
    const { container, toggles } = await render();
    await act(async () => toggle(container)?.click());
    expect(toggles).toEqual([true]);
    expect(toggle(container)?.getAttribute("aria-checked")).toBe("true");
    expect(container.textContent).toContain("Medium");
    expect(container.textContent).toContain("High");
    expect(container.textContent).toContain("Ultra");
  });
});
