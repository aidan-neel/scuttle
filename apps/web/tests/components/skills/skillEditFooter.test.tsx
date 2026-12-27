import { beforeEach, describe, expect, test } from "bun:test";
import { act, useState } from "react";
import { SkillEditFooter } from "../../../src/components/skills/SkillEditFooter.tsx";
import {
  buttonByText,
  buttonNamed,
  renderComponent,
  typeInto,
  useCloudSettingsHarness,
  waitForGone,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const PROMPT = 'input[aria-label="Ask an agent to edit"]';

let asked: Array<string> = [];
let saves = 0;

function Footer() {
  const [editing, setEditing] = useState(false);

  return (
    <SkillEditFooter
      leadAgent={null}
      editing={editing}
      saving={false}
      onEdit={() => setEditing(true)}
      onAsk={(instruction) => asked.push(instruction)}
      onCancel={() => setEditing(false)}
      onSave={() => {
        saves += 1;
      }}
    />
  );
}

const openPrompt = async (host: HTMLElement) => {
  await act(async () => buttonByText(host, "Ask an agent to edit")?.click());
  const input = host.querySelector<HTMLInputElement>(PROMPT);
  if (input === null) throw new Error("The prompt did not open.");

  return input;
};

describe("skill edit footer", () => {
  beforeEach(() => {
    asked = [];
    saves = 0;
  });

  test("sends a trimmed instruction once there is one, then returns to the buttons", async () => {
    const host = await renderComponent(Footer, "Ask an agent to edit");
    const input = await openPrompt(host);

    expect(document.activeElement).toBe(input);
    expect(buttonNamed(host, "Send")?.disabled).toBe(true);
    await typeInto(input, "  Add an example  ");
    expect(buttonNamed(host, "Send")?.disabled).toBe(false);
    await act(async () => buttonNamed(host, "Send")?.click());

    await waitForGone(PROMPT);
    expect(asked).toEqual(["Add an example"]);
    expect(buttonByText(host, "Edit")).toBeDefined();
  });

  test("Escape closes the prompt without asking and hands focus back to the button", async () => {
    const host = await renderComponent(Footer, "Ask an agent to edit");
    const input = await openPrompt(host);

    await typeInto(input, "Never mind");
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    await waitForGone(PROMPT);
    expect(asked).toEqual([]);
    expect(document.activeElement?.textContent).toBe("Ask an agent to edit");
  });

  test("editing swaps the buttons for Cancel and Save, and Cancel swaps them back", async () => {
    const host = await renderComponent(Footer, "Ask an agent to edit");

    await act(async () => buttonByText(host, "Edit")?.click());
    await waitForText(host, "Cancel");
    await act(async () => buttonByText(host, "Save")?.click());
    expect(saves).toBe(1);

    await act(async () => buttonByText(host, "Cancel")?.click());
    await waitForText(host, "Ask an agent to edit");
  });

  test("cancelling an edit leaves focus alone after an earlier Escape from the prompt", async () => {
    const host = await renderComponent(Footer, "Ask an agent to edit");
    const input = await openPrompt(host);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await waitForGone(PROMPT);

    await act(async () => buttonByText(host, "Edit")?.click());
    await waitForText(host, "Cancel");
    await act(async () => buttonByText(host, "Cancel")?.click());
    await waitForText(host, "Ask an agent to edit");

    expect(document.activeElement?.textContent).not.toBe("Ask an agent to edit");
  });
});
