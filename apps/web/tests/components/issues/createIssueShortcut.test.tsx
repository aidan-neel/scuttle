import { describe, expect, test } from "bun:test";
import { act } from "react";
import {
  buttonNamed,
  ORLA,
  createIssue,
  descriptionElement,
  installCreateIssueDialogHarness,
  issueDialog,
  openDialog,
  pressKey,
  renderPage,
  SIVI,
  settle,
  titleInput,
  typeDescription,
  typeTitle,
} from "../../support/createIssueDialogHarness.tsx";

installCreateIssueDialogHarness();

const chords: ReadonlyArray<readonly [string, KeyboardEventInit]> = [
  ["⌘↵", { key: "Enter", metaKey: true }],
  ["Ctrl+Enter", { key: "Enter", ctrlKey: true }],
];

const pillNamed = (prefix: string) => {
  const pill = [...(issueDialog()?.querySelectorAll("button") ?? [])].find((button) =>
    button.getAttribute("aria-label")?.startsWith(`${prefix}, `),
  );
  if (pill === undefined) throw new Error(`The ${prefix} pill is not on screen.`);
  return pill;
};

const menuIsOpen = () => document.querySelector('[role="menu"]') !== null;

const menuItemNamed = (name: string) => {
  const item = [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')].find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!(item instanceof HTMLElement)) throw new Error(`No ${name} item is in the open menu.`);
  return item;
};

const pickFromPill = async (prefix: string, item: string) => {
  await act(async () => pillNamed(prefix).click());
  await settle();
  await act(async () => menuItemNamed(item).click());
  await settle();
  const pill = pillNamed(prefix);
  await act(async () => pill.focus());
  return pill;
};

describe("New issue create shortcut", () => {
  test("lists projects and routes creation and default assignment to the selected project", async () => {
    await renderPage();
    await openDialog();
    await typeTitle("Project issue");
    await act(async () => pillNamed("Project").click());
    await settle();
    expect(
      [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent),
    ).toEqual(["Scuttle", "Atlas", "Empty"]);
    await act(async () => menuItemNamed("Empty").click());
    await settle();
    expect(issueDialog()?.textContent).toContain("No agent in this project");
    expect(buttonNamed("Create issue")?.disabled).toBe(true);
    await pressKey(titleInput(), { key: "Enter", ctrlKey: true });
    expect(createIssue).not.toHaveBeenCalled();
    await pickFromPill("Project", "Atlas");
    await pressKey(titleInput(), { key: "Enter", ctrlKey: true });
    expect(createIssue.mock.calls[0]?.[0]).toBe(ORLA.id);
    expect(createIssue.mock.calls[0]?.[1].assignee).toEqual({ kind: "agent", agentId: ORLA.id });
  });

  describe.each(chords)("%s", (_, chord) => {
    test("on the Assignee pill after a pick creates the issue and leaves the menu closed", async () => {
      await renderPage({ defaultProjectId: SIVI.projectId });
      await openDialog();
      await typeTitle("Crash on launch");
      const pill = await pickFromPill("Assignee", "Unassigned");
      expect(document.activeElement === pill).toBe(true);

      await pressKey(pill, chord);

      expect(menuIsOpen()).toBe(false);
      expect(createIssue).toHaveBeenCalledTimes(1);
      expect(createIssue.mock.calls[0]?.[1]).toMatchObject({
        title: "Crash on launch",
        assignee: { kind: "unassigned" },
      });
      expect(issueDialog() === null).toBe(true);
    });

    test("on the Priority pill after a pick creates the issue and leaves the menu closed", async () => {
      await renderPage();
      await openDialog();
      await typeTitle("Crash on launch");
      const pill = await pickFromPill("Priority", "High");

      await pressKey(pill, chord);

      expect(menuIsOpen()).toBe(false);
      expect(createIssue).toHaveBeenCalledTimes(1);
      expect(createIssue.mock.calls[0]?.[1]).toMatchObject({ priority: "high" });
    });

    test("in the title field creates the issue once", async () => {
      await renderPage();
      await openDialog();
      await typeTitle("Crash on launch");

      await pressKey(titleInput(), chord);

      expect(createIssue).toHaveBeenCalledTimes(1);
      expect(issueDialog() === null).toBe(true);
    });

    test("in the description creates the issue once", async () => {
      await renderPage();
      await openDialog();
      await typeTitle("Crash on launch");
      await typeDescription("Steps to reproduce");
      const description = descriptionElement();
      if (description === null) throw new Error("The description field is not on screen.");

      await pressKey(description, chord);

      expect(createIssue).toHaveBeenCalledTimes(1);
      expect(createIssue.mock.calls[0]?.[1]).toMatchObject({ description: "Steps to reproduce" });
    });

    test("inside an open pill menu is left to the menu and creates nothing", async () => {
      await renderPage();
      await openDialog();
      await typeTitle("Crash on launch");
      await act(async () => pillNamed("Priority").click());
      await settle();
      const item = menuItemNamed("High");

      await pressKey(item, chord);

      expect(createIssue).not.toHaveBeenCalled();
      expect(issueDialog() === null).toBe(false);
    });

    test("with an empty title creates nothing and keeps the pill menu closed", async () => {
      await renderPage();
      await openDialog();
      const pill = await pickFromPill("Priority", "High");

      await pressKey(pill, chord);

      expect(menuIsOpen()).toBe(false);
      expect(createIssue).not.toHaveBeenCalled();
      expect(issueDialog()?.textContent).toContain("Title is required.");
    });
  });

  test("Ctrl+Enter with focus on the dialog itself creates the issue", async () => {
    await renderPage();
    await openDialog();
    await typeTitle("Crash on launch");
    const popup = issueDialog();
    if (!(popup instanceof HTMLElement)) throw new Error("New issue is not open.");
    await act(async () => popup.focus());

    await pressKey(popup, { key: "Enter", ctrlKey: true });

    expect(createIssue).toHaveBeenCalledTimes(1);
  });

  test("Ctrl+Enter while an IME is composing creates nothing", async () => {
    await renderPage();
    await openDialog();
    await typeTitle("Crash on launch");

    await pressKey(titleInput(), { key: "Enter", ctrlKey: true, isComposing: true });

    expect(createIssue).not.toHaveBeenCalled();
    expect(issueDialog() === null).toBe(false);
  });

  test("plain Enter on the Assignee pill still opens its menu", async () => {
    await renderPage({ defaultProjectId: SIVI.projectId });
    await openDialog();
    await typeTitle("Crash on launch");
    const pill = pillNamed("Assignee");
    await act(async () => pill.focus());

    await pressKey(pill, { key: "Enter" });

    expect(menuIsOpen()).toBe(true);
    expect(createIssue).not.toHaveBeenCalled();
  });
});
