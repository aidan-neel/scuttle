import { describe, expect, spyOn, test } from "bun:test";
import { act } from "react";
import { CloudSection } from "../../../src/components/settings/CloudSection.tsx";
import {
  buttonByText,
  buttonNamed,
  EMAIL_USER,
  inputLabelled,
  radioByText,
  renderComponent,
  requests,
  setRoutes,
  SIGNED_IN,
  SIGNED_OUT,
  switchNamed,
  typeInto,
  useCloudSettingsHarness,
  waitForGone,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const renderSection = (settledText: string) => renderComponent(CloudSection, settledText);

const openSignIn = async (host: HTMLElement) => {
  await act(async () => buttonByText(host, "Sign in")?.click());
  await waitForText(document.body, "Continue with GitHub");
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  if (dialog === null) throw new Error("The sign-in dialog did not open.");

  return dialog;
};

describe("CloudSection", () => {
  test.each([
    { status: 503, body: { error: "Scuttle Connect is unreachable." }, shown: "unreachable" },
    { status: 404, body: undefined, shown: "HTTP 404" },
  ])("shows the error inline when status returns $status", async ({ status, body, shown }) => {
    setRoutes({ "/api/cloud/status": { status, body } });
    const errors = spyOn(console, "error");

    const host = await renderSection("Scuttle Connect is unavailable");

    expect(host.textContent).toContain(shown);
    expect(buttonByText(host, "Retry")).toBeDefined();
    expect(buttonByText(host, "Privacy policy")).toBeDefined();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  test("shows a compact sign-in row and disables account features when signed out", async () => {
    setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_OUT } });

    const host = await renderSection("Not signed in");

    expect(host.textContent).toContain("Sign in to Scuttle Connect to sync settings");
    expect(buttonByText(host, "Sign in")?.textContent).toBe("Sign in");
    expect(host.querySelector('input[type="email"], input[type="password"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(buttonByText(host, "Sync now")).toBeUndefined();
    expect(host.textContent).not.toContain("Cloud server");
    expect(host.querySelector('input[aria-label="Cloud server URL"]')).toBeNull();
    expect(switchNamed(host, "Settings sync")?.hasAttribute("data-disabled")).toBe(true);
    expect(host.querySelector('[data-sync-state="off"]')).not.toBeNull();
    expect(host.textContent).not.toContain("curl -fsSL");
    expect(host.textContent).not.toContain("Danger zone");
    expect(switchNamed(host, "Send usage metrics")?.getAttribute("aria-checked")).toBe("true");
  });

  test("opens the sign-in dialog with email and GitHub sign-in from the Sign in button", async () => {
    setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_OUT } });
    const host = await renderSection("Not signed in");

    const dialog = await openSignIn(host);

    expect(inputLabelled(dialog, "Email").autocomplete).toBe("email");
    expect(inputLabelled(dialog, "Password").autocomplete).toBe("current-password");
    expect(radioByText(dialog, "Create account")).toBeDefined();
    expect(buttonByText(dialog, "Continue with GitHub")).toBeDefined();
  });

  test("signs in with email and password, closes the dialog, and shows the account", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_OUT },
      "/api/cloud/signin/password": { status: 200, body: EMAIL_USER },
      "/api/cloud/environments": { status: 200, body: { environments: [] } },
    });
    const host = await renderSection("Not signed in");
    const dialog = await openSignIn(host);

    await typeInto(inputLabelled(dialog, "Email"), " mona@example.com ");
    await typeInto(inputLabelled(dialog, "Password"), "hunter2-hunter2");
    await act(async () => dialog.querySelector("form")?.requestSubmit());
    await waitForText(host, "mona@example.com");
    await waitForGone('[role="dialog"]');

    expect(requests.find((request) => request.url === "/api/cloud/signin/password")?.body).toEqual({
      mode: "sign-in",
      email: "mona@example.com",
      password: "hunter2-hunter2",
    });
    expect(buttonByText(host, "Sign out")).toBeDefined();
    expect(host.textContent).not.toContain("Not signed in");
  });

  test("shows the cloud's error inline when the password is wrong", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_OUT },
      "/api/cloud/signin/password": {
        status: 401,
        body: { error: "Email or password is incorrect." },
      },
    });
    const host = await renderSection("Not signed in");
    const dialog = await openSignIn(host);

    await typeInto(inputLabelled(dialog, "Email"), "mona@example.com");
    await typeInto(inputLabelled(dialog, "Password"), "wrong");
    await act(async () => dialog.querySelector("form")?.requestSubmit());
    await waitForText(dialog, "Email or password is incorrect.");

    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("incorrect");
  });

  test("asks for an 8-character password before creating an account", async () => {
    setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_OUT } });
    const host = await renderSection("Not signed in");
    const dialog = await openSignIn(host);

    await act(async () => radioByText(dialog, "Create account")?.click());
    await typeInto(inputLabelled(dialog, "Email"), "mona@example.com");
    await typeInto(inputLabelled(dialog, "Password"), "short");
    await act(async () => dialog.querySelector("form")?.requestSubmit());

    expect(inputLabelled(dialog, "Password").autocomplete).toBe("new-password");
    expect(dialog.textContent).toContain("Use at least 8 characters.");
    expect(requests.some((request) => request.url === "/api/cloud/signin/password")).toBe(false);
  });

  test("turns the metrics switch off and disables it when DO_NOT_TRACK blocks it", async () => {
    const blocked = { ...SIGNED_OUT, telemetry: { enabled: true, blockedBy: "DO_NOT_TRACK" } };
    setRoutes({ "/api/cloud/status": { status: 200, body: blocked } });

    const host = await renderSection("Turned off by DO_NOT_TRACK=1");
    const metricsSwitch = switchNamed(host, "Send usage metrics");

    expect(metricsSwitch?.getAttribute("aria-checked")).toBe("false");
    expect(metricsSwitch?.hasAttribute("data-disabled")).toBe(true);
  });

  test("shows the profile, account rows, sync badge, and danger zone last when signed in", async () => {
    setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_IN } });

    const host = await renderSection("Signed in with GitHub as @octocat");

    expect(switchNamed(host, "Settings sync")?.getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector('[data-sync-state="synced"]')).not.toBeNull();
    expect(buttonNamed(host, "Edit display name")).not.toBeNull();
    expect(buttonNamed(host, "Add email")).not.toBeNull();
    expect(buttonNamed(host, "Set password")).toBeNull();
    expect(host.textContent).toContain("Add an email first to set a password.");
    const headings = [...host.querySelectorAll("h2")].map((h) => h.textContent);
    expect(headings).toEqual([
      "Account",
      "Settings sync",
      "Cloud projects",
      "Usage metrics",
      "Danger zone",
    ]);
    expect(host.textContent).not.toContain("What is sent");
    expect(host.textContent).not.toContain("Linked environments");
  });

  test("opens What's collected as a dialog and offers the privacy policy beside it", async () => {
    setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_OUT } });
    const host = await renderSection("Send usage metrics");

    await act(async () => buttonByText(host, "What's collected")?.click());
    await waitForText(document.body, "Never sent");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Prompts, replies");
    await act(async () => buttonByText(document.body, "Done")?.click());
    await waitForGone('[role="dialog"]');

    expect(buttonByText(host, "Privacy policy")).toBeDefined();
  });

  test("changes the display name through its dialog and shows the new name", async () => {
    const renamed = {
      ...EMAIL_USER,
      account: { ...EMAIL_USER.account, user: { ...EMAIL_USER.account.user, name: "Mona Lisa" } },
    };
    setRoutes({
      "/api/cloud/status": { status: 200, body: EMAIL_USER },
      "/api/cloud/profile": { status: 200, body: renamed },
    });
    const host = await renderSection("mona@example.com");

    await act(async () => buttonNamed(host, "Edit display name")?.click());
    await waitForText(document.body, "Edit display name");
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    if (dialog === null) throw new Error("The display name dialog did not open.");
    await typeInto(inputLabelled(dialog, "Display name"), "  Mona Lisa ");
    await act(async () => dialog.querySelector("form")?.requestSubmit());
    await waitForText(host, "Mona Lisa");

    expect(requests.find((request) => request.url === "/api/cloud/profile")?.body).toEqual({
      displayName: "Mona Lisa",
    });
  });

  test("asks for the current password before changing an email account's email", async () => {
    setRoutes({ "/api/cloud/status": { status: 200, body: EMAIL_USER } });
    const host = await renderSection("mona@example.com");

    await act(async () => buttonNamed(host, "Change email")?.click());
    await waitForText(document.body, "Current password");
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    if (dialog === null) throw new Error("The email dialog did not open.");
    await typeInto(inputLabelled(dialog, "New email"), "lisa@example.com");
    await act(async () => dialog.querySelector("form")?.requestSubmit());

    expect(dialog.textContent).toContain("Enter your current password to confirm.");
    expect(requests.some((request) => request.url === "/api/cloud/profile")).toBe(false);
  });

  test("shows the email for an email account", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: EMAIL_USER },
      "/api/cloud/environments": { status: 200, body: { environments: [] } },
    });

    const host = await renderSection("mona@example.com");

    expect(host.textContent).not.toContain("on GitHub");
  });
});
