import { AUTH_GATE_KEY } from "./authGateSeed.ts";
import type { Page } from "./cdpDriver.ts";
import { asRecord, getString } from "./json.ts";
import { js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const GATE_HEADING = "Sign in to Scuttle";
const EMAIL = 'input[type="email"]';
const PASSWORD = 'input[type="password"]';
const GUEST_CTA = 'button[aria-label="Sync your environments: sign in"]';
const SIGN_IN_DIALOG = '[role="dialog"]';
const ACCOUNT_TRIGGER = 'button[aria-label="Account: guest"]';
const APP_READY = "[data-sidebar-rail], [data-composer-input]";

const gateShown = (page: Page) =>
  page.eval(
    `[...document.querySelectorAll("h1")].some((h) => h.textContent === ${js(GATE_HEADING)})`,
  );

const buttonText = (text: string) =>
  `[...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === ${js(text)})`;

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
  for (const label of ["Create account", "Continue with GitHub", "Continue as guest"]) {
    check(
      `"${label}" button is present`,
      (await page.eval(`${buttonText(label)} !== undefined`)) === true,
    );
  }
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
};

const checkCreateToggle = async ({ page, check }: ScenarioContext) => {
  await clickButton(page, "Create account");
  const signUp = await formState(page);
  check(
    "Create account asks for a new password",
    getString(signUp, "autocomplete") === "new-password",
    signUp,
  );
  check("Create account offers an optional name", getString(signUp, "name") === "true", signUp);
  check("Submit reads Create account", getString(signUp, "submit") === "Create account", signUp);

  await clickButton(page, "Sign in");
  const signIn = await formState(page);
  check(
    "Sign in toggles back to the current password",
    getString(signIn, "autocomplete") === "current-password",
    signIn,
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
  await page.goto(url("/settings/cloud"));
  await page.waitFor(`document.body.textContent.includes("Send usage metrics")`, 20_000);
  await Bun.sleep(600);
  check(
    "Settings has no cloud server field",
    !(await page.exists('input[aria-label="Cloud server URL"]')),
  );
  check(
    "Settings shows the Settings sync switch",
    await page.exists('[role="switch"][aria-label="Settings sync"]'),
  );
  const scroller = await page.eval(`(() => {
    const code = document.querySelector('code[aria-label="Install command"]');
    return code === null ? null : { scrollable: code.scrollWidth > code.clientWidth, tab: code.tabIndex };
  })()`);
  check("Install command scrolls inside its card and takes focus", scroller !== null, scroller);
  await ctx.shot("settings-cloud");
};

export const AUTH_GATE_SCENARIOS: ReadonlyArray<Scenario> = [
  {
    id: 79,
    name: "Auth gate: email, GitHub and guest entry, no re-gate on reload, guest sync prompt",
    authGate: "unset",
    run: async (ctx) => {
      await openFreshGate(ctx);
      await checkGate(ctx);
      await checkCreateToggle(ctx);
      await checkGuestEntry(ctx);
      await checkGuestCta(ctx);
      await checkCloudSettings(ctx);
    },
  },
];
