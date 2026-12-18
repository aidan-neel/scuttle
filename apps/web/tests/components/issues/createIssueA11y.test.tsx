import { describe, expect, spyOn, test } from "bun:test";
import { act } from "react";
import {
  buttonNamed,
  descriptionElement,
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

  test("omits the Images button and file picker", async () => {
    await renderPage();
    await openDialog();

    expect(buttonNamed("Images", issueDialog() ?? document)).toBeNull();
    expect(issueDialog()?.querySelector('input[type="file"]')).toBeNull();
  });

  test("turns off inline predictions, spellcheck, autocorrect, and autocapitalize on the Description without React warnings", async () => {
    const errors = spyOn(console, "error");
    const warnings = spyOn(console, "warn");

    await renderPage();
    await openDialog();
    const description = descriptionElement();

    expect(description?.getAttribute("writingsuggestions")).toBe("false");
    expect(description?.getAttribute("spellcheck")).toBe("false");
    expect(description?.getAttribute("autocorrect")).toBe("off");
    expect(description?.getAttribute("autocapitalize")).toBe("off");
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });
});
