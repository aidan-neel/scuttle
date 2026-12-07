import { describe, expect, test } from "bun:test";
import { act } from "react";
import { CloudSection } from "../../../src/components/settings/CloudSection.tsx";
import {
  buttonNamed,
  EMAIL_USER,
  inputLabelled,
  renderComponent,
  requests,
  setRoutes,
  SIGNED_IN,
  typeInto,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const GITHUB_WITH_EMAIL = {
  ...SIGNED_IN,
  account: {
    ...SIGNED_IN.account,
    user: { ...SIGNED_IN.account.user, email: "mona@example.com", hasPassword: false },
  },
};

const openDialog = async (host: HTMLElement, button: string, heading: string) => {
  await act(async () => buttonNamed(host, button)?.click());
  await waitForText(document.body, heading);
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  if (dialog === null) throw new Error(`The ${heading} dialog did not open.`);

  return dialog;
};

const submit = (dialog: HTMLElement) =>
  act(async () => dialog.querySelector("form")?.requestSubmit());

describe("account dialogs", () => {
  test("keeps the dialog open and editable when Connect rejects the current password", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: EMAIL_USER },
      "/api/cloud/password/change": {
        status: 403,
        body: { error: "The current password is incorrect." },
      },
    });
    const host = await renderComponent(CloudSection, "mona@example.com");
    const dialog = await openDialog(host, "Change password", "Other devices sign out");

    await typeInto(inputLabelled(dialog, "Current password"), "not-my-password");
    await typeInto(inputLabelled(dialog, "New password"), "a brand new password");
    await submit(dialog);
    await waitForText(dialog, "The current password is incorrect.");

    expect(dialog.querySelector("fieldset")?.disabled).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
  });

  test("leaves the form editable when a field fails before anything is sent", async () => {
    setRoutes({ "/api/cloud/status": { status: 200, body: EMAIL_USER } });
    const host = await renderComponent(CloudSection, "mona@example.com");
    const dialog = await openDialog(host, "Change password", "Other devices sign out");

    await submit(dialog);

    expect(dialog.textContent).toContain("Enter your current password.");
    expect(dialog.querySelector("fieldset")?.disabled).toBe(false);
    expect(requests.some((request) => request.url === "/api/cloud/password/change")).toBe(false);
  });

  test("sets a first password on a GitHub account that has an email", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: GITHUB_WITH_EMAIL },
      "/api/cloud/password/change": { status: 200, body: GITHUB_WITH_EMAIL },
    });
    const host = await renderComponent(CloudSection, "mona@example.com");
    const dialog = await openDialog(host, "Set password", "sign in with your email");

    expect(dialog.querySelectorAll('input[type="password"]')).toHaveLength(1);
    await typeInto(inputLabelled(dialog, "New password"), "a brand new password");
    await submit(dialog);

    expect(requests.find((request) => request.url === "/api/cloud/password/change")?.body).toEqual({
      newPassword: "a brand new password",
    });
  });

  test("adds an email to a GitHub account without asking for a password", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/profile": { status: 200, body: GITHUB_WITH_EMAIL },
    });
    const host = await renderComponent(CloudSection, "No email on this account");
    const dialog = await openDialog(host, "Add email", "Add an email address");

    expect(dialog.querySelector('input[type="password"]')).toBeNull();
    await typeInto(inputLabelled(dialog, "New email"), "Mona@Example.com");
    await submit(dialog);
    await waitForText(host, "mona@example.com");

    expect(requests.find((request) => request.url === "/api/cloud/profile")?.body).toEqual({
      email: "mona@example.com",
    });
  });
});
