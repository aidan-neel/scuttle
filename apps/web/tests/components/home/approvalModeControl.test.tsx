import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ModelSelection, RuntimeMode } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { act, type ReactNode, useState } from "react";
import type { Root } from "react-dom/client";
import { ApprovalModeControl } from "../../../src/components/home/ApprovalModeControl.tsx";
import { ComposerBottomBar } from "../../../src/components/home/ComposerBottomBar.tsx";

type ClientModule = typeof import("react-dom/client");

const SELECTION: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-opus-5-5",
};

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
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

const mount = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
  return container;
};

const renderControl = async (initial: RuntimeMode) => {
  const changes: RuntimeMode[] = [];
  function Harness() {
    const [mode, setMode] = useState<RuntimeMode>(initial);
    return (
      <ApprovalModeControl
        mode={mode}
        onChange={(next) => {
          changes.push(next);
          setMode(next);
        }}
      />
    );
  }
  const container = await mount(<Harness />);
  const radio = (label: string) => {
    const found = [...container.querySelectorAll<HTMLElement>("[role='radio']")].find(
      (item) => item.textContent === label,
    );
    if (found === undefined) throw new Error(`No "${label}" approvals option.`);
    return found;
  };
  const labels = () =>
    [...container.querySelectorAll("[role='radio']")].map((item) => item.textContent);
  return { radio, labels, changes };
};

describe("approvals control in the model picker", () => {
  test("offers every mode from strictest to Full, with Full selectable", async () => {
    const { radio, labels, changes } = await renderControl("auto");
    expect(labels()).toEqual(["Ask", "Edits", "Auto", "Full"]);
    expect(radio("Auto").getAttribute("aria-checked")).toBe("true");

    await act(async () => radio("Full").click());
    expect(changes).toEqual(["full-access"]);
    expect(radio("Full").getAttribute("aria-checked")).toBe("true");
    const hint = document.querySelector("[data-approvals-hint]");
    expect(hint?.textContent).toBe("Runs everything without asking.");
    expect(hint?.className).not.toContain("text-warning");
  });

  test("steps a full-access thread down to Ask or Edits", async () => {
    const { radio, changes } = await renderControl("full-access");

    await act(async () => radio("Edits").click());
    await act(async () => radio("Ask").click());
    expect(changes).toEqual(["auto-accept-edits", "approval-required"]);
  });

  test("the composer bar has no separate approvals chip and names the mode on the model", async () => {
    const container = await mount(
      <ComposerBottomBar
        project={undefined}
        status={undefined}
        contextUsage={undefined}
        providers={[]}
        modelSelection={SELECTION}
        onModelSelectionChange={() => undefined}
        runtimeMode="approval-required"
        onRuntimeModeChange={() => undefined}
      />,
    );

    expect(container.querySelector('[aria-label^="Approvals"]')).toBeNull();
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toContain(SELECTION.model);
    expect(buttons[0]?.textContent).toContain("approvals Ask");
  });
});

describe("the model pill under full access", () => {
  test("names Full to screen readers without a visible warning badge", async () => {
    const bar = (runtimeMode: RuntimeMode) => (
      <ComposerBottomBar
        project={undefined}
        status={undefined}
        contextUsage={undefined}
        providers={[]}
        modelSelection={SELECTION}
        onModelSelectionChange={() => undefined}
        runtimeMode={runtimeMode}
        onRuntimeModeChange={() => undefined}
      />
    );
    const container = await mount(bar("full-access"));
    expect(container.querySelector("[data-full-access]")).toBeNull();
    expect(container.querySelector("button")?.textContent).toContain(", approvals Full");

    await act(async () => root?.render(bar("auto")));
    expect(container.querySelector("[data-full-access]")).toBeNull();
    expect(container.querySelector("button")?.textContent).toContain(", approvals Auto");
  });
});
