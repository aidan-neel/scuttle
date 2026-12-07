import { AUTH_GATE_KEY } from "./authGateSeed.ts";
import type { Page } from "./cdpDriver.ts";
import { asRecord, getString } from "./json.ts";
import { js, type Scenario, type ScenarioContext, succeeds } from "./scenarioKit.ts";

const GATE_HEADING = "Sign in to Scuttle";
const EMAIL = 'input[type="email"]';
const PASSWORD = 'input[type="password"]';
const GUEST_CTA = 'button[aria-label="Sync your environments: sign in"]';
const SIGN_IN_DIALOG = '[role="dialog"]';
const ACCOUNT_TRIGGER = 'button[aria-label="Account: guest"]';
const APP_READY = "[data-sidebar-rail], [data-composer-input]";
const PREFERENCES = "scuttle.preferences.v1";
const ACCOUNT_GROUP = "#settings-cloud-account";

const gateShown = (page: Page) =>
  page.eval(
    `[...document.querySelectorAll("h1")].some((h) => h.textContent === ${js(GATE_HEADING)})`,
  );

const buttonText = (text: string) =>
  `[...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === ${js(text)})`;

const RADIO = '[role="radio"]';

const radioText = (text: string) =>
  `[...document.querySelectorAll(${js(RADIO)})].find((r) => r.textContent?.trim() === ${js(text)})`;

const pickMode = async (page: Page, text: string) => {
  const picked = await page.pick(RADIO, { text, exact: true });
  if (picked === null) throw new Error(`No mode radio reads "${text}".`);
  await page.click(picked);
};

const clickButton = async (page: Page, text: string) => {
  const picked = await page.pick("button", { text, exact: true });
  if (picked === null) throw new Error(`No button reads "${text}".`);
  await page.click(picked);
};

const formState = async (page: Page) =>
  asRecord(
    await page.eval(`(() => {
      const password = document.querySelector(${js(PASSWORD)});
      const submit = document.querySelector("form button[type=submit]");
      return {
        autocomplete: password?.getAttribute("autocomplete") ?? "",
        submit: submit?.textContent?.trim() ?? "",
        name: String(document.querySelector('input[autocomplete="name"]') !== null),
      };
    })()`),
    "form state",
  );

const openFreshGate = async ({ page, url }: ScenarioContext) => {
  await page.goto(url("/"));
  await page.eval(`localStorage.removeItem(${js(AUTH_GATE_KEY)})`);
  await page.goto(url("/"));
  await page.waitFor(`document.querySelector(${js(EMAIL)}) !== null`, 20_000);
  await Bun.sleep(400);
};

const checkGate = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  check("Gate shows the sign-in heading", (await gateShown(page)) === true);
  check("Gate hides the app shell", !(await page.exists(APP_READY)));
  check(
    "Email field has focus",
    (await page.eval(`document.activeElement?.type === "email"`)) === true,
  );
  check(
    "Email field autocompletes email",
    (await page.eval(`document.querySelector(${js(EMAIL)})?.autocomplete`)) === "email",
  );
  check("Password field is present", await page.exists(PASSWORD));
  check(
    "Sign in and Create account are one radio group with Sign in checked",
    (await page.eval(
      `${radioText("Sign in")}?.getAttribute("aria-checked") === "true" && ${radioText("Create account")} !== undefined`,
    )) === true,
  );
  for (const label of ["Continue with GitHub", "Continue as guest"]) {
    check(
      `"${label}" button is present`,
      (await page.eval(`${buttonText(label)} !== undefined`)) === true,
    );
  }
  check(
    "Gate mentions Scuttle Connect and never Scuttle Cloud",
    (await page.eval(
      `document.body.textContent.includes("Scuttle Connect") && !document.body.textContent.includes("Scuttle Cloud")`,
    )) === true,
  );
  await ctx.shot("gate");

  await page.press("Tab");
  check(
    "Tab moves from email to password",
    (await page.eval(`document.activeElement?.type === "password"`)) === true,
  );
  await page.press("Enter");
  await page.waitFor(`document.querySelector('[role="alert"]') !== null`, 3_000);
  check(
    "Enter submits and flags the empty email without a request",
    (await page.text('[role="alert"]'))?.includes("valid email") === true,
  );
  check(
    "A failed submit moves focus to the invalid email and marks it",
    (await page.eval(
      `document.activeElement?.type === "email" && document.activeElement.getAttribute("aria-invalid") === "true"`,
    )) === true,
  );
  await page.type("mona@example.com");
  await page.waitForGone('[role="alert"]', 3_000);
  check("Editing the email clears its error", !(await page.exists('[role="alert"]')));
};

const submitReads = (page: Page, text: string) =>
  page.waitFor(
    `document.querySelector("form button[type=submit]")?.textContent?.trim() === ${js(text)}`,
    3_000,
  );

const checkPasswordReveal = async ({ page, check }: ScenarioContext) => {
  const toggle = 'button[aria-label="Show password"]';
  check("Password has a show toggle", await page.exists(`${toggle}[aria-pressed="false"]`));
  await page.click(toggle);
  check(
    "Show reveals the password as text",
    (await page.eval(`document.querySelector('input[name="password"]')?.type`)) === "text",
  );
  await page.click(toggle);
  check("Hide masks it again", await page.exists(PASSWORD));
};

const checkCreateToggle = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await pickMode(page, "Create account");
  await submitReads(page, "Create account");
  const signUp = await formState(page);
  check(
    "Create account asks for a new password",
    getString(signUp, "autocomplete") === "new-password",
    signUp,
  );
  check("Create account offers an optional name", getString(signUp, "name") === "true", signUp);
  check("Submit reads Create account", getString(signUp, "submit") === "Create account", signUp);
  check(
    "The Create account segment is checked",
    (await page.eval(
      `document.querySelector('${RADIO}[aria-checked="true"]')?.textContent?.trim()`,
    )) === "Create account",
  );
  check(
    "Create account explains the password minimum",
    (await page.eval(`document.body.textContent.includes("At least 8 characters")`)) === true,
  );
  await page.focus('input[autocomplete="new-password"]');
  await page.type("hunter22");
  check(
    "Reaching the password minimum is announced",
    await succeeds(
      page.waitFor(
        `[...document.querySelectorAll('[role="status"]')].some((s) => s.textContent === "Password is long enough.")`,
        3_000,
      ),
    ),
  );
  await Bun.sleep(300);
  await ctx.shot("create-account");

  await pickMode(page, "Sign in");
  await submitReads(page, "Sign in");
  const signIn = await formState(page);
  check(
    "Sign in toggles back to the current password",
    getString(signIn, "autocomplete") === "current-password",
    signIn,
  );
};

const checkModeKeys = async ({ page, check }: ScenarioContext) => {
  await page.eval(`${radioText("Sign in")}?.focus()`);
  await page.press("ArrowRight");
  await submitReads(page, "Create account");
  check(
    "ArrowRight on the mode switch selects Create account and keeps focus on it",
    (await page.eval(
      `document.activeElement?.textContent?.trim() === "Create account" && document.activeElement.getAttribute("aria-checked") === "true"`,
    )) === true,
  );
  await page.press("ArrowLeft");
  await submitReads(page, "Sign in");
  check(
    "ArrowLeft returns to Sign in",
    (await page.eval(`${radioText("Sign in")}?.getAttribute("aria-checked") === "true"`)) === true,
  );
};

const checkGuestEntry = async (ctx: ScenarioContext) => {
  const { page, check, url } = ctx;
  await clickButton(page, "Continue as guest");
  await page.waitForSelector(APP_READY, 20_000);
  check("Continue as guest enters the app", (await gateShown(page)) === false);
  check(
    "Guest choice is stored",
    (await page.eval(`localStorage.getItem(${js(AUTH_GATE_KEY)})`)) === "guest",
  );

  await page.goto(url("/"));
  await page.waitForSelector(APP_READY, 20_000);
  await Bun.sleep(600);
  check("Reload does not show the gate again", (await gateShown(page)) === false);
};

const checkGuestCta = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.waitForSelector(GUEST_CTA, 10_000);
  const cta = await page.rect(GUEST_CTA);
  const viewportHeight = Number(await page.eval("window.innerHeight"));
  check(
    "Guest sync prompt sits at the bottom left",
    cta !== null && cta.x < 120 && cta.y + cta.height > viewportHeight - 120,
    cta,
  );
  const account = await page.eval(`(() => {
    const trigger = document.querySelector(${js(ACCOUNT_TRIGGER)});
    const avatar = trigger?.querySelector("span[aria-hidden]")?.getBoundingClientRect();
    const name = trigger?.querySelector("span.truncate")?.getBoundingClientRect();
    return {
      text: trigger?.textContent?.trim() ?? null,
      status: trigger?.querySelector('[role="status"]') !== null,
      offset: avatar && name ? Math.abs(avatar.top + avatar.height / 2 - (name.top + name.height / 2)) : null,
    };
  })()`);
  const footer = asRecord(account, "account");
  check(
    "The account footer shows only the avatar and Guest, centered, with no server status",
    footer.text === "Guest" &&
      footer.status === false &&
      typeof footer.offset === "number" &&
      footer.offset <= 1,
    footer,
  );
  await ctx.shot("guest-cta");

  await page.click(GUEST_CTA);
  await page.waitForSelector(SIGN_IN_DIALOG, 5_000);
  await page.waitFor(`document.activeElement?.closest(${js(SIGN_IN_DIALOG)}) != null`, 3_000);
  check(
    "Prompt opens the sign-in dialog with email focused",
    (await page.eval(`document.activeElement?.type === "email"`)) === true,
  );
  check(
    "Dialog offers GitHub sign-in",
    (await page.eval(
      `[...document.querySelectorAll(${js(`${SIGN_IN_DIALOG} button`)})].some((b) => b.textContent?.includes("Continue with GitHub"))`,
    )) === true,
  );
  await Bun.sleep(300);
  await ctx.shot("sign-in-dialog");
  await page.press("Escape");
  await page.waitForGone(SIGN_IN_DIALOG, 5_000);
};

const checkCloudSettings = async (ctx: ScenarioContext) => {
  const { page, check, url } = ctx;
  await page.goto(url("/settings/connect"));
  await page.waitFor(`document.body.textContent.includes("Send usage metrics")`, 20_000);
  await Bun.sleep(600);
  check(
    "/settings/connect redirects cleanly to /settings/cloud",
    (await page.eval("window.location.pathname")) === "/settings/cloud",
  );
  check(
    "Settings shows Connect & Account and Scuttle Connect branding without Scuttle Cloud",
    (await page.eval(
      `document.body.textContent.includes("Connect & Account") && document.body.textContent.includes("Scuttle Connect") && !document.body.textContent.includes("Scuttle Cloud")`,
    )) === true,
  );
  check(
    "Settings has no cloud server field",
    !(await page.exists('input[aria-label="Cloud server URL"]')),
  );
  check(
    "Settings shows the Settings sync switch",
    await page.exists('[role="switch"][aria-label="Settings sync"]'),
  );
  check(
    "Connect & Account shows no install command; linking lives on the Environments page",
    !(await page.exists('code[aria-label="Install command"]')) &&
      (await page.eval(`!document.body.textContent.includes("curl -fsSL")`)) === true,
  );
  await clickButton(page, "What's collected");
  await page.waitForSelector(SIGN_IN_DIALOG, 5_000);
  check(
    "What's collected opens as a dialog instead of an inline list",
    (await page.text(SIGN_IN_DIALOG))?.includes("Never sent") === true,
  );
  await page.press("Escape");
  await page.waitForGone(SIGN_IN_DIALOG, 5_000);
  await ctx.shot("settings-cloud");
};

const signInTriggerFocused = (page: Page) =>
  page.eval(
    `document.activeElement?.tagName === "BUTTON" && document.activeElement.textContent?.trim() === "Sign in" && document.activeElement.closest(${js(SIGN_IN_DIALOG)}) === null`,
  );

const openSettingsSignIn = async (page: Page) => {
  await page.click(`${ACCOUNT_GROUP} button`);
  await page.waitForSelector(SIGN_IN_DIALOG, 5_000);
  await page.waitFor(`document.activeElement?.closest(${js(SIGN_IN_DIALOG)}) != null`, 3_000);
};

const checkSettingsSignInRow = async (ctx: ScenarioContext) => {
  const { page, check, url } = ctx;
  const row = await page.eval(`(() => {
    const group = document.querySelector(${js(ACCOUNT_GROUP)});
    const buttons = [...(group?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.trim());
    return {
      text: group?.textContent ?? "",
      buttons,
      inputs: group?.querySelectorAll("input").length ?? -1,
    };
  })()`);
  const account = asRecord(row, "account group");
  check(
    "Signed-out Account group is one compact row with a Sign in button and no inline form",
    getString(account, "text").startsWith("AccountNot signed in") &&
      getString(account, "text").includes("Sign in to Scuttle Connect to sync settings") &&
      JSON.stringify(account.buttons) === JSON.stringify(["Sign in"]) &&
      account.inputs === 0,
    account,
  );

  await openSettingsSignIn(page);
  check(
    "Sign in opens the sign-in dialog with email focused",
    (await page.eval(`document.activeElement?.type === "email"`)) === true,
  );
  check(
    "The dialog offers Sign in, Create account and GitHub",
    (await page.eval(
      `${radioText("Sign in")} !== undefined && ${radioText("Create account")} !== undefined && [...document.querySelectorAll(${js(`${SIGN_IN_DIALOG} button`)})].some((b) => b.textContent?.includes("Continue with GitHub"))`,
    )) === true,
  );
  await Bun.sleep(300);
  await ctx.shot("settings-cloud-sign-in-dialog");
  await page.press("Escape");
  await page.waitForGone(SIGN_IN_DIALOG, 5_000);
  check("Escape returns focus to the Sign in button", (await signInTriggerFocused(page)) === true);

  await openSettingsSignIn(page);
  await page.click(`${SIGN_IN_DIALOG} button[aria-label="Close"]`);
  await page.waitForGone(SIGN_IN_DIALOG, 5_000);
  check("Close returns focus to the Sign in button", (await signInTriggerFocused(page)) === true);

  const saved = await page.eval(`localStorage.getItem(${js(PREFERENCES)})`);
  await page.eval(
    `localStorage.setItem(${js(PREFERENCES)}, JSON.stringify({ theme: "daylight" }))`,
  );
  await page.goto(url("/settings/cloud"));
  await page.waitFor(
    `document.querySelector(${js(ACCOUNT_GROUP)})?.textContent?.includes("Not signed in") === true`,
    20_000,
  );
  await Bun.sleep(600);
  await ctx.shot("settings-cloud-daylight");
  await page.eval(
    typeof saved === "string"
      ? `localStorage.setItem(${js(PREFERENCES)}, ${js(saved)})`
      : `localStorage.removeItem(${js(PREFERENCES)})`,
  );
};

export const AUTH_GATE_SCENARIOS: ReadonlyArray<Scenario> = [
  {
    id: 79,
    name: "Auth gate: email, GitHub and guest entry, no re-gate on reload, guest sync prompt, settings sign-in modal",
    authGate: "unset",
    run: async (ctx) => {
      await openFreshGate(ctx);
      await checkGate(ctx);
      await checkPasswordReveal(ctx);
      await checkCreateToggle(ctx);
      await checkModeKeys(ctx);
      await checkGuestEntry(ctx);
      await checkGuestCta(ctx);
      await checkCloudSettings(ctx);
      await checkSettingsSignInRow(ctx);
    },
  },
];
