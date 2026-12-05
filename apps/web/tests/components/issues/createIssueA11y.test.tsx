import { describe, expect, test } from "bun:test";
import { act } from "react";
import {
  buttonNamed,
  installCreateIssueDialogHarness,
  issueDialog,
  openDialog,
  pressKey,
  renderPage,
  titleInput,
} from "../../support/createIssueDialogHarness.tsx";

installCreateIssueDialogHarness();

describe("New issue dialog accessibility", () => {
  test("names the title field Issue title", async () => {
    await renderPage();
    await openDialog();

    expect(titleInput().getAttribute("aria-label")).toBe("Issue title");
  });

  test("returns focus to New issue when Esc closes the dialog opened from the keyboard", async () => {
    await renderPage();
    const opener = buttonNamed("New issue");
    await act(async () => opener?.focus());
    await openDialog();
    expect(document.activeElement === titleInput()).toBe(true);

    await pressKey(titleInput(), { key: "Escape" });

    expect(issueDialog()).toBeNull();
    expect(document.activeElement === opener).toBe(true);
  });

  test("returns focus to New issue when Esc closes the dialog a click opened with the page focused", async () => {
    await renderPage();
    const opener = buttonNamed("New issue");
    const decoy = document.createElement("button");
    document.body.append(decoy);
    const { createRoot } = await import("react-dom/client");
    const { seedStaleDialogFocus } = await import("../../support/staleDialogFocus.tsx");
    const seedRoot = createRoot(document.body.appendChild(document.createElement("div")));
    await seedStaleDialogFocus(seedRoot, decoy);
    expect(document.activeElement === document.body).toBe(true);

    await openDialog();
    await pressKey(titleInput(), { key: "Escape" });

    expect(issueDialog()).toBeNull();
    expect(document.activeElement === opener).toBe(true);
    await act(async () => seedRoot.unmount());
  });

  test("keeps the Images button in the plain Tab order", async () => {
    await renderPage();
    await openDialog();

    expect(buttonNamed("Images", issueDialog() ?? document)?.getAttribute("tabindex")).toBe("0");
  });
});
