import { beforeEach, describe, expect, test } from "bun:test";
import { act, useState } from "react";
import { StackHeader } from "../../../src/components/skills/StackHeader.tsx";
import type { StackView } from "../../../src/lib/stackView.ts";
import {
  buttonByText,
  nextTask,
  renderComponent,
  useCloudSettingsHarness,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

let actions: Array<string> = [];
const record = (action: string) => () => void actions.push(action);

function Header() {
  const [view, setView] = useState<StackView>("skills");

  return (
    <StackHeader
      view={view}
      syncNeedsAttention
      busy={false}
      onViewChange={setView}
      onRescan={record("rescan")}
      onWriteSkill={record("write")}
      onAddFromGit={record("git")}
      onSync={record("sync")}
    />
  );
}

const selectedTab = (host: HTMLElement) =>
  host.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');

const press = (key: string) =>
  act(async () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });

describe("stack header", () => {
  beforeEach(() => {
    actions = [];
  });

  test("arrow keys move the selected tab and focus, wrapping at the ends", async () => {
    const host = await renderComponent(Header, "Agent stack");
    await act(async () => selectedTab(host)?.focus());

    await press("ArrowRight");
    expect(selectedTab(host)?.textContent).toBe("Instructions");
    expect(document.activeElement).toBe(selectedTab(host));

    await press("ArrowLeft");
    await press("ArrowLeft");
    expect(selectedTab(host)?.textContent).toBe("Invocations");
    expect(host.querySelectorAll('[role="tab"][tabindex="0"]')).toHaveLength(1);
  });

  test("says in words that Sync needs attention", async () => {
    const host = await renderComponent(Header, "Agent stack");

    expect(buttonByText(host, "Sync")?.textContent).toBe("Sync, needs attention");
  });

  test("offers only the actions of the open view", async () => {
    const host = await renderComponent(Header, "Agent stack");
    expect(buttonByText(host, "Rescan")).toBeDefined();
    expect(buttonByText(host, "Sync now")).toBeUndefined();

    await act(async () => buttonByText(host, "Sync")?.click());
    expect(buttonByText(host, "Rescan")).toBeUndefined();
    await act(async () => buttonByText(host, "Sync now")?.click());

    expect(actions).toEqual(["sync"]);
  });

  test("adds a skill by writing it or from Git", async () => {
    const host = await renderComponent(Header, "Agent stack");

    for (const label of ["Write a skill", "Add from Git"]) {
      await act(async () => buttonByText(host, "Add skill")?.click());
      await nextTask();
      const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
      await act(async () => items.find((item) => item.textContent === label)?.click());
      await nextTask();
    }

    expect(actions).toEqual(["write", "git"]);
  });
});
