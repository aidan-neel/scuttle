import { describe, expect, test } from "bun:test";
import { act, useState } from "react";
import { SearchField } from "../../../src/components/settings/primitives.tsx";
import { SegmentedControl } from "../../../src/components/ui/SegmentedControl.tsx";
import {
  buttonNamed,
  radioByText,
  renderComponent,
  typeInto,
  useCloudSettingsHarness,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

function SendKey() {
  const [value, setValue] = useState<"enter" | "mod">("enter");

  return (
    <SegmentedControl
      label="Send key"
      value={value}
      onValueChange={setValue}
      options={[
        { value: "enter", label: "Enter" },
        { value: "mod", label: "Ctrl Enter" },
      ]}
    />
  );
}

function Search() {
  const [value, setValue] = useState("");

  return (
    <>
      <span>Settings</span>
      <SearchField value={value} onChange={setValue} placeholder="Search settings" />
    </>
  );
}

describe("SegmentedControl", () => {
  test("keeps exactly one thumb, on the checked segment", async () => {
    const host = await renderComponent(SendKey, "Ctrl Enter");
    await act(async () => radioByText(host, "Ctrl Enter")?.click());

    const thumbs = [...host.querySelectorAll('[role="radio"] > [aria-hidden="true"]')];

    expect(radioByText(host, "Ctrl Enter")?.getAttribute("aria-checked")).toBe("true");
    expect(thumbs.map((thumb) => thumb.parentElement?.textContent)).toEqual(["Ctrl Enter"]);
  });
});

describe("SearchField", () => {
  test("offers a clear button only while there is a query, and keeps the field focused", async () => {
    const host = await renderComponent(Search, "Settings");
    const input = host.querySelector("input");
    if (input === null) throw new Error("No search input.");
    expect(buttonNamed(host, "Clear search")).toBeNull();

    await typeInto(input, "send");
    await act(async () => buttonNamed(host, "Clear search")?.click());

    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    expect(buttonNamed(host, "Clear search")).toBeNull();
  });
});
