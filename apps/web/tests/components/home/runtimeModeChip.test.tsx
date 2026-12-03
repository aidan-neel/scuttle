import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ModelSelection, RuntimeMode } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { ComposerBottomBar } from "../../../src/components/home/ComposerBottomBar.tsx";
import { toggleRuntimeMode } from "../../../src/components/home/RuntimeModeChip.tsx";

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

const render = async (initial: RuntimeMode | null) => {
  const changes: RuntimeMode[] = [];
  function Harness() {
    const [mode, setMode] = useState<RuntimeMode>(initial ?? "auto");
    return (
      <ComposerBottomBar
        project={undefined}
        status={undefined}
        contextUsage={undefined}
        providers={[]}
        modelSelection={SELECTION}
        onModelSelectionChange={() => undefined}
        {...(initial === null
          ? {}
          : {
              runtimeMode: mode,
              onRuntimeModeChange: (next: RuntimeMode) => {
                changes.push(next);
                setMode(next);
              },
            })}
      />
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Harness />));
  return { container, changes };
};

const chip = (container: HTMLElement) => container.querySelector('[aria-label^="Approvals:"]');

describe("composer approvals chip", () => {
  test("toggles between Auto and Ask, and moves full access to Ask", () => {
    expect(toggleRuntimeMode("auto")).toBe("approval-required");
    expect(toggleRuntimeMode("approval-required")).toBe("auto");
    expect(toggleRuntimeMode("full-access")).toBe("approval-required");
  });

  test("switches the thread from Auto to Ask and back when clicked", async () => {
    const { container, changes } = await render("auto");
    const button = chip(container);
    if (!(button instanceof HTMLButtonElement)) throw new Error("No approvals chip rendered");
    expect(button.textContent).toBe("Auto");
    expect(button.getAttribute("aria-pressed")).toBe("false");

    await act(async () => button.click());
    expect(changes).toEqual(["approval-required"]);
    expect(button.textContent).toBe("Ask");
    expect(button.getAttribute("aria-label")).toBe("Approvals: Ask");
    expect(button.getAttribute("aria-pressed")).toBe("true");

    await act(async () => button.click());
    expect(changes).toEqual(["approval-required", "auto"]);
    expect(button.textContent).toBe("Auto");
  });

  test("stays hidden when the composer cannot change approvals", async () => {
    const { container } = await render(null);
    expect(chip(container)).toBeNull();
  });
});
