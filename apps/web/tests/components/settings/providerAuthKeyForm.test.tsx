import { beforeEach, describe, expect, test } from "bun:test";
import type { ProviderAuthInfo } from "@scuttle/contracts";
import { act } from "react";
import { ProviderApiKeyForm } from "../../../src/components/settings/ProviderApiKeyForm.tsx";
import {
  buttonByText,
  inputLabelled,
  renderComponent,
  requests,
  setRoutes,
  typeInto,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const KEY_URL = "/api/provider-auth/copilot/api-key";
const LABEL = "GitHub token (Copilot Requests)";
const REJECTION = "Classic ghp_ tokens can't call Copilot. Use a fine-grained token.";

let saved: Array<ProviderAuthInfo> = [];

function Form() {
  return (
    <ProviderApiKeyForm
      providerId="copilot"
      spec={{
        label: LABEL,
        placeholder: "github_pat_…",
        docsUrl: "https://github.com/settings/personal-access-tokens/new",
      }}
      help="Classic ghp_ tokens don't work."
      onSaved={(info) => saved.push(info)}
    />
  );
}

describe("provider API key form", () => {
  beforeEach(() => {
    saved = [];
  });

  test("shows a typed rejection inline and keeps the form open", async () => {
    setRoutes({ [KEY_URL]: { status: 200, body: { kind: "rejected", message: REJECTION } } });
    const host = await renderComponent(Form, LABEL);
    const input = inputLabelled(host, LABEL);

    await typeInto(input, "ghp_0123456789abcdefghij");
    await act(async () => buttonByText(host, "Verify & save")?.click());
    await waitForText(host, REJECTION);

    expect(requests.map((request) => request.url)).toEqual([KEY_URL]);
    expect(saved).toEqual([]);
    expect(input.value).toBe("ghp_0123456789abcdefghij");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(REJECTION);
  });

  test("links the help text to the input", async () => {
    setRoutes({});
    const host = await renderComponent(Form, LABEL);
    const input = inputLabelled(host, LABEL);
    const helpId = input.getAttribute("aria-describedby") ?? "";

    expect(document.getElementById(helpId)?.textContent).toBe("Classic ghp_ tokens don't work.");
  });
});
