import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { expect, test, spyOn } from "bun:test";
import { VaultSecretId, type SavedSecretSummary } from "@scuttle/contracts";
import { act } from "react";
import { getPlatformApi } from "../../../src/lib/platformEvents.ts";

test("Settings adds, rotates and deletes a masked vault entry", async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const { createRoot } = await import("react-dom/client");
  const { SecretsSection } = await import("../../../src/components/settings/SecretsSection.tsx");
  const api = await getPlatformApi();
  const entry = {
    id: VaultSecretId.make(crypto.randomUUID()),
    name: "TOKEN",
    label: "Access token",
    masked: "••••1234",
    createdAt: "2026-12-10T00:00:00Z",
    updatedAt: "2026-12-10T00:00:00Z",
    lastUsedAt: null,
  };
  let entries: SavedSecretSummary[] = [];
  const list = spyOn(api, "listSavedSecrets").mockImplementation(async () => entries);
  const save = spyOn(api, "saveSecret").mockImplementation(async ({ secret }) => {
    const next = { ...entry, masked: "••••" + secret.slice(-4) };
    entries = [next];
    return next;
  });
  const remove = spyOn(api, "deleteSavedSecret").mockImplementation(async () => {
    entries = [];
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const click = async (text: string) =>
    act(async () => {
      const button = [...host.querySelectorAll("button")].find((item) => item.textContent === text);
      if (!button) throw new Error("Missing button " + text);
      button.click();
    });
  const type = async (selector: string, value: string) =>
    act(async () => {
      const input = host.querySelector<HTMLInputElement>(selector)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  try {
    await act(async () => root.render(<SecretsSection />));
    expect(host.textContent).toContain("AES-256-GCM");
    await click("Add secret");
    await type('[aria-label="Key name"]', "TOKEN");
    await type('[aria-label="Label"]', "Access token");
    await type("input[type=password]", "fixture-only-1234");
    expect(host.innerHTML).not.toContain("fixture-only");
    await click("Save secret");
    expect(save).toHaveBeenCalledWith({
      name: "TOKEN",
      label: "Access token",
      secret: "fixture-only-1234",
    });
    expect(host.textContent).toContain("••••1234");
    await click("Rotate");
    expect(host.querySelector<HTMLInputElement>("input[type=password]")?.value).toBe("");
    await type("input[type=password]", "fixture-only-5678");
    await click("Save secret");
    expect(host.textContent).toContain("••••5678");
    await click("Delete");
    expect(remove).not.toHaveBeenCalled();
    await click("Delete secret");
    expect(remove).toHaveBeenCalledWith(entry.id);
    expect(host.textContent).toContain("No saved secrets");
  } finally {
    await act(async () => root.unmount());
    list.mockRestore();
    save.mockRestore();
    remove.mockRestore();
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  }
});
