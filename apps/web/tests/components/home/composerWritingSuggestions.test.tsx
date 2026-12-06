import { describe, expect, spyOn, test } from "bun:test";
import { setupComposerHarness } from "../../support/composerHarness.tsx";

const { mountComposer } = setupComposerHarness();

describe("composer writing suggestions", () => {
  test("turns off inline predictions, spellcheck, autocorrect, and autocapitalize without React warnings", async () => {
    const errors = spyOn(console, "error");
    const warnings = spyOn(console, "warn");

    const { editor } = await mountComposer("writing-suggestions");
    const editable = editor.getRootElement();

    expect(editable?.getAttribute("writingsuggestions")).toBe("false");
    expect(editable?.getAttribute("spellcheck")).toBe("false");
    expect(editable?.getAttribute("autocorrect")).toBe("off");
    expect(editable?.getAttribute("autocapitalize")).toBe("off");
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });
});
