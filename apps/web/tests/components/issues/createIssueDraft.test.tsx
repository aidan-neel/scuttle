import { describe, expect, test } from "bun:test";
import { AgentIssueId } from "@scuttle/shared/ids";
import { act } from "react";
import {
  attachImage,
  buttonNamed,
  click,
  createIssue,
  deleteImage,
  descriptionElement,
  descriptionText,
  imageChips,
  installCreateIssueDialogHarness,
  issueDialog,
  ORLA,
  openDialog,
  pressKey,
  rerenderPage,
  renderPage,
  SIVI,
  settle,
  titleInput,
  typeDescription,
  typeTitle,
  uploadImage,
} from "../../support/createIssueDialogHarness.tsx";
import { TEST_TIME } from "../../support/workspaceFixtures.ts";

installCreateIssueDialogHarness();

const pressEscape = (target: Element) => pressKey(target, { key: "Escape" });

const clickBackdrop = async () => {
  const backdrop = document.querySelector(".scrim-backdrop");
  if (backdrop === null) throw new Error("The backdrop is not on screen.");
  await act(async () => {
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      const init = { bubbles: true, cancelable: true, button: 0 };
      backdrop.dispatchEvent(
        type.startsWith("pointer")
          ? new PointerEvent(type, { ...init, pointerType: "mouse" })
          : new MouseEvent(type, init),
      );
    }
  });
  await settle();
};

const fillDraft = async () => {
  await typeTitle("Crash on launch");
  await typeDescription("Steps to reproduce\nOpen the app");
  await attachImage();
};

const expectDraftKept = () => {
  expect(titleInput().value).toBe("Crash on launch");
  expect(descriptionText()).toContain("Steps to reproduce");
  expect(descriptionText()).toContain("Open the app");
  expect(imageChips()).toBe(1);
};

const closers: ReadonlyArray<readonly [string, () => Promise<void>]> = [
  [
    "Escape",
    async () => {
      const popup = issueDialog();
      if (popup === null) throw new Error("New issue is not open.");
      await pressEscape(popup);
    },
  ],
  ["a backdrop click", clickBackdrop],
  ["the close button", () => click("Close")],
];

describe("New issue draft", () => {
  test.each(closers)(
    "closing with %s keeps the whole draft for the next open",
    async (_, close) => {
      await renderPage();
      await openDialog();
      await fillDraft();
      expect(uploadImage).toHaveBeenCalledTimes(1);

      await close();
      expect(issueDialog()).toBeNull();

      await openDialog();
      expectDraftKept();
      expect(document.activeElement).toBe(titleInput());
      expect(deleteImage).not.toHaveBeenCalled();
    },
  );

  test("a kept draft keeps its own project and column when reopened from another project", async () => {
    await renderPage({ defaultProjectId: SIVI.projectId });
    await openDialog();
    await typeTitle("Crash on launch");
    await pressEscape(titleInput());

    await rerenderPage({ defaultProjectId: ORLA.projectId, initialState: "done" });
    await openDialog();

    expect(titleInput().value).toBe("Crash on launch");
    expect(issueDialog()?.textContent).toContain("Scuttle");
    expect(issueDialog()?.textContent).toContain("Todo");
  });

  test("picking a project alone counts as a draft and survives Escape", async () => {
    await renderPage({ defaultProjectId: SIVI.projectId });
    await openDialog();
    const trigger = issueDialog()?.querySelector("button[aria-haspopup]");
    if (!trigger) throw new Error("The project picker is not on screen.");
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
    await settle();
    const atlas = [...document.querySelectorAll('[role="menuitem"]')].find((item) =>
      item.textContent?.includes("Atlas"),
    );
    if (!(atlas instanceof HTMLElement)) throw new Error("The project menu did not open.");
    await act(async () => atlas.click());
    await settle();
    expect(buttonNamed("Discard")).not.toBeNull();

    await pressEscape(titleInput());
    await openDialog();

    expect(issueDialog()?.textContent).toContain("Atlas");
    expect(buttonNamed("Discard")).not.toBeNull();
  });

  test("Escape waits while the issue is being created, so a late reply cannot wipe a reopened draft", async () => {
    let finish: () => void = () => undefined;
    createIssue.mockImplementationOnce(async (agentId, input) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return {
        id: AgentIssueId.make("issue-2"),
        agentId,
        key: "SIVI-2",
        title: input.title,
        description: "",
        state: "todo",
        priority: "normal",
        assignee: { kind: "unassigned" },
        createdBy: "user",
        labels: [],
        createdAt: TEST_TIME,
        updatedAt: TEST_TIME,
      };
    });
    await renderPage();
    await openDialog();
    await typeTitle("Slow create");
    await click("Create issue");

    await pressEscape(titleInput());
    expect(issueDialog()).not.toBeNull();

    await act(async () => finish());
    await settle();
    expect(issueDialog()).toBeNull();
    await openDialog();
    expect(titleInput().value).toBe("");
  });

  test("Escape in the image preview closes only the preview and keeps the draft", async () => {
    await renderPage();
    await openDialog();
    await fillDraft();
    const chip = document.querySelector('[data-embed-kind="image"]');
    if (chip === null) throw new Error("The image chip did not render.");
    await act(async () => chip.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await settle();
    const dialogs = document.querySelectorAll('[role="dialog"]');
    expect(dialogs.length).toBe(2);

    await pressEscape(dialogs[dialogs.length - 1]!);

    expect(document.querySelectorAll('[role="dialog"]').length).toBe(1);
    expectDraftKept();
  });

  test("creating the issue clears the draft so the next New issue opens empty", async () => {
    await renderPage();
    await openDialog();
    await fillDraft();

    await click("Create issue");

    expect(createIssue).toHaveBeenCalledTimes(1);
    expect(createIssue.mock.calls[0]?.[1]).toMatchObject({
      title: "Crash on launch",
      attachmentIds: ["att-1"],
    });
    expect(issueDialog()).toBeNull();

    await openDialog();
    expect(titleInput().value).toBe("");
    expect(descriptionText()).toBe("");
    expect(imageChips()).toBe(0);
    expect(buttonNamed("Discard")).toBeNull();
    expect(deleteImage).not.toHaveBeenCalled();
  });

  test("Discard throws the draft and its uploads away, and the next open is empty", async () => {
    await renderPage();
    await openDialog();
    await fillDraft();

    await click("Discard");

    expect(issueDialog()).toBeNull();
    expect(deleteImage).toHaveBeenCalledWith("att-1");

    await openDialog();
    expect(titleInput().value).toBe("");
    expect(descriptionText()).toBe("");
    expect(imageChips()).toBe(0);
    expect(createIssue).not.toHaveBeenCalled();
  });

  test("an untouched form closes with Escape and reopens fresh for the current project and column", async () => {
    await renderPage({ defaultProjectId: SIVI.projectId });
    await openDialog();
    expect(buttonNamed("Discard")).toBeNull();

    await pressEscape(titleInput());
    expect(issueDialog()).toBeNull();

    await rerenderPage({ defaultProjectId: ORLA.projectId, initialState: "done" });
    await openDialog();

    expect(titleInput().value).toBe("");
    expect(issueDialog()?.textContent).toContain("Atlas");
    expect(issueDialog()?.textContent).toContain("Done");
    expect(buttonNamed("Discard")).toBeNull();
  });

  test("turns off spellcheck, autocorrect, and autocapitalize on the description", async () => {
    await renderPage();
    await openDialog();

    const description = descriptionElement();
    expect(description?.getAttribute("spellcheck")).toBe("false");
    expect(description?.getAttribute("autocorrect")).toBe("off");
    expect(description?.getAttribute("autocapitalize")).toBe("off");
  });
});
