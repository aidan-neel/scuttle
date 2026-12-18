import { hostname } from "node:os";
import type { Page } from "./cdpDriver.ts";
import { asRecord, getString, records } from "./json.ts";
import { js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const DIALOG = '[role="dialog"]';
const ACCOUNT_GROUP = "#settings-cloud-account";
const PREFERENCES = "scuttle.preferences.v1";
const EMAIL = "ada@example.com";
const PASSWORD = "analytical-engine-1";
const THEMES = ["obsidian", "daylight"] as const;

const clickText = async (page: Page, selector: string, text: string) => {
  const picked = await page.pick(selector, { text, exact: true });
  if (picked === null) throw new Error(`No ${selector} reads "${text}".`);
  await page.click(picked);
};

const typeInto = async (page: Page, selector: string, text: string) => {
  await page.focus(selector);
  await page.type(text);
};

const dialogOpen = async (page: Page, heading: string) => {
  await page.waitFor(
    `document.querySelector(${js(`${DIALOG} h2`)})?.textContent === ${js(heading)}`,
    5_000,
  );
  await Bun.sleep(350);
};

const closeWithEscape = async (page: Page) => {
  await page.press("Escape");
  await page.waitForGone(DIALOG, 5_000);
  await Bun.sleep(150);
};

const focusedText = (page: Page) => page.eval(`document.activeElement?.textContent?.trim() ?? ""`);

export const openSettings = async (
  { page, url }: ScenarioContext,
  section: string,
  ready: string,
) => {
  await page.goto(url(`/settings/${section}`));
  await page.waitFor(`document.body.textContent.includes(${js(ready)})`, 20_000);
  await Bun.sleep(500);
};

export const setTheme = async (ctx: ScenarioContext, theme: string) => {
  const saved = await ctx.page.eval(`localStorage.getItem(${js(PREFERENCES)}) ?? "{}"`);
  const next = { ...asRecord(JSON.parse(String(saved)), "preferences"), theme };
  await ctx.page.eval(`localStorage.setItem(${js(PREFERENCES)}, ${js(JSON.stringify(next))})`);
};

export const signUp = async (ctx: ScenarioContext, email = EMAIL) => {
  const { page, check } = ctx;
  await openSettings(ctx, "cloud", "Not signed in");
  await page.click(`${ACCOUNT_GROUP} button`);
  await page.waitForSelector(DIALOG, 5_000);
  await clickText(page, '[role="radio"]', "Create account");
  await typeInto(page, `${DIALOG} input[type="email"]`, email);
  await typeInto(page, `${DIALOG} input[autocomplete="new-password"]`, PASSWORD);
  await typeInto(page, `${DIALOG} input[autocomplete="name"]`, "Ada Lovelace");
  await page.press("Enter");
  await page.waitForGone(DIALOG, 15_000);
  await page.waitFor(`document.body.textContent.includes("Sign out")`, 10_000);
  check(
    "Creating an account against the Connect stub signs in",
    (await page.text(ACCOUNT_GROUP))?.includes(email) === true,
  );
};

const checkNav = async ({ page, check }: ScenarioContext) => {
  const nav = asRecord(
    await page.eval(`(() => {
      const groups = [...document.querySelectorAll('nav[aria-label="Settings"] > div')];
      const labels = (index) => [...(groups[index]?.querySelectorAll("a") ?? [])].map((a) => a.textContent?.trim());
      const byTitle = Object.fromEntries(groups.map((g, i) => [g.firstElementChild?.textContent?.trim(), labels(i)]));
      return { workspace: byTitle.Workspace ?? [], system: byTitle.System ?? [] };
    })()`),
    "nav",
  );
  check(
    "Workspace lists General, Connect & Account, then Environments",
    JSON.stringify(nav.workspace).startsWith('["General","Connect & Account","Environments"'),
    nav,
  );
  check(
    "System lists Updates, Backend, and Developer, with no Environment entry",
    JSON.stringify(nav.system) === '["Updates","Backend","Developer"]',
    nav,
  );
};

const checkConnectPage = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const layout = asRecord(
    await page.eval(`(() => ({
      headings: [...document.querySelectorAll("main h2, h2")].map((h) => h.textContent).join("|"),
      badge: document.querySelector("[data-sync-state]")?.textContent ?? "",
      inlineFacts: document.body.textContent.includes("What is sent"),
      installCommand: document.querySelector('code[aria-label="Install command"]') !== null,
      rows: ["Edit display name", "Change email", "Change password"].every((label) => document.querySelector(\`button[aria-label="\${label}"]\`) !== null),
    }))()`),
    "connect layout",
  );
  check(
    "Connect & Account groups run Account, Settings sync, Cloud projects, Usage metrics, then Danger zone last",
    getString(layout, "headings").endsWith(
      "Account|Settings sync|Cloud projects|Usage metrics|Danger zone",
    ),
    layout,
  );
  check("Sync status is a badge", getString(layout, "badge").length > 0, layout);
  check("Account has display name, email, and password rows", layout.rows === true, layout);
  check(
    "Usage metrics and the page hold no inline fact list or install command",
    layout.inlineFacts === false && layout.installCommand === false,
    layout,
  );
  await page.waitFor(`document.querySelector('[data-sync-state="synced"]') !== null`, 10_000);
  check(
    "Auto-sync against the stub settles on a Synced badge",
    String(await page.eval(`document.querySelector("[data-sync-state]")?.textContent`)).includes(
      "Synced",
    ),
  );
};

const checkMetricsDialogs = async (
  { page, check }: ScenarioContext,
  theme: string,
  shot: (name: string) => Promise<void>,
) => {
  await clickText(page, "button", "What's collected");
  await dialogOpen(page, "What usage metrics include");
  check(
    `[${theme}] What's collected opens with Sent and Never sent`,
    (await page.text(DIALOG))?.includes("Never sent") === true,
  );
  await shot("whats-collected");
  await closeWithEscape(page);
  check(
    `[${theme}] Escape returns focus to What's collected`,
    (await focusedText(page)) === "What's collected",
  );

  await clickText(page, "button", "Privacy policy");
  await dialogOpen(page, "Privacy policy");
  await shot("privacy-policy");
  await closeWithEscape(page);
  check(
    `[${theme}] Escape returns focus to Privacy policy`,
    (await focusedText(page)) === "Privacy policy",
  );
};

const checkAccountDialogs = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.click('button[aria-label="Change password"]');
  await dialogOpen(page, "Change password");
  check(
    "Change password asks for the current and the new password",
    (await page.count(`${DIALOG} input[type="password"]`)) === 2,
  );
  await ctx.shot("obsidian-change-password");
  await typeInto(page, `${DIALOG} input[name="currentPassword"]`, PASSWORD);
  await typeInto(page, `${DIALOG} input[name="newPassword"]`, `${PASSWORD}-2`);
  await page.press("Enter");
  await page.waitForGone(DIALOG, 5_000);
  check("Changing the password saves and closes the dialog", true);

  await page.click('button[aria-label="Change email"]');
  await dialogOpen(page, "Change email");
  await typeInto(page, `${DIALOG} input[type="email"]`, "countess@example.com");
  await typeInto(page, `${DIALOG} input[name="currentPassword"]`, `${PASSWORD}-2`);
  await ctx.shot("obsidian-change-email");
  await page.press("Enter");
  await page.waitForGone(DIALOG, 5_000);
  await page.waitFor(
    `document.querySelector(${js(ACCOUNT_GROUP)})?.textContent?.includes("countess@example.com") === true`,
    5_000,
  );
  check("Changing the email shows the new address in the Account group", true);

  await page.click('button[aria-label="Edit display name"]');
  await dialogOpen(page, "Edit display name");
  await page.eval(`document.activeElement?.select?.()`);
  await page.type("Countess Lovelace");
  await page.press("Enter");
  await page.waitFor(
    `document.querySelector(${js(ACCOUNT_GROUP)})?.textContent?.includes("Countess Lovelace") === true`,
    5_000,
  );
  check("Editing the display name updates the profile header", true);
  await page.waitForGone(DIALOG, 5_000);
};

const startPairing = async ({ h }: ScenarioContext) => {
  const response = await fetch(`${h.connectUrl}/v1/environments/pair/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "build-box",
      hostname: "build-box.local",
      os: "linux",
      arch: "x64",
      scuttleVersion: "0.4.2",
    }),
  });
  const record = asRecord(await response.json(), "pair start");
  return {
    code: getString(record, "code"),
    pollSecret: getString(record, "pollSecret"),
  };
};

const checkEnvironments = async (ctx: ScenarioContext, theme: string) => {
  const { page, check } = ctx;
  check(
    `[${theme}] Environments shows no install command until the modal opens`,
    !(await page.exists('code[aria-label="Install command"]')) &&
      (await page.eval(`!document.body.textContent.includes("curl -fsSL")`)) === true,
  );
  await ctx.shot(`${theme}-environments`);

  await clickText(page, "button", "Link environment");
  await dialogOpen(page, "Link an environment");
  const scroller = asRecord(
    await page.eval(`(() => {
      const code = document.querySelector('code[aria-label="Install command"]');
      return { scrollable: code !== null && code.scrollWidth > code.clientWidth, tab: code?.tabIndex ?? -1, focused: document.activeElement?.getAttribute("aria-label") ?? "" };
    })()`),
    "command",
  );
  check(
    `[${theme}] Link modal shows a scrollable, focusable install command and focuses the code input`,
    scroller.scrollable === true && scroller.tab === 0 && scroller.focused === "Pairing code",
    scroller,
  );
  await ctx.shot(`${theme}-link-modal`);
  await clickText(page, '[role="radio"]', "Already installed");
  await Bun.sleep(200);
  check(
    `[${theme}] Already installed switches the command to scuttle pair`,
    (await page.text('code[aria-label="Install command"]')) === "scuttle pair",
  );
  await closeWithEscape(page);
  check(
    `[${theme}] Escape returns focus to Link environment`,
    (await focusedText(page)) === "Link environment",
  );
};

export const linkMachine = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const { code, pollSecret } = await startPairing(ctx);
  await clickText(page, "button", "Link environment");
  await dialogOpen(page, "Link an environment");
  await page.type(code.toLowerCase().replace("-", ""));
  await page.press("Enter");
  await page.waitFor(
    `document.querySelector(${js(DIALOG)})?.textContent?.includes("Linked build-box.") === true`,
    5_000,
  );
  await ctx.shot("obsidian-link-success");
  await page.waitForGone(DIALOG, 5_000);
  await page.waitFor(`document.body.textContent.includes("Linux · x64 · v0.4.2")`, 5_000);
  check(
    "A newly approved machine waits for its first heartbeat",
    (await page.eval(
      `document.body.textContent.includes("Connecting") && document.body.textContent.includes("Code approved.")`,
    )) === true,
  );
  return { pollSecret };
};

export const bringMachineOnline = async ({ h }: ScenarioContext, pollSecret: string) => {
  const pollResponse = await fetch(`${h.connectUrl}/v1/environments/pair/poll`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pollSecret }),
  });
  const poll = asRecord(await pollResponse.json(), "pair poll");
  const environmentId = getString(poll, "environmentId");
  const machineToken = getString(poll, "machineToken");
  const heartbeat = await fetch(
    `${h.connectUrl}/v1/environments/${encodeURIComponent(environmentId)}/heartbeat`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${machineToken}`,
      },
      body: JSON.stringify({ scuttleVersion: "0.4.2", localServer: "up" }),
    },
  );
  if (!heartbeat.ok) throw new Error(`Heartbeat failed: ${heartbeat.status}`);
};

const shootTheme = async (ctx: ScenarioContext, theme: string) => {
  const { page, check } = ctx;
  await setTheme(ctx, theme);
  await openSettings(ctx, "cloud", "Sign out");
  await ctx.shot(`${theme}-connect-account`);
  await page.eval(
    `document.querySelector("#settings-cloud-danger")?.scrollIntoView({ block: "end" })`,
  );
  await Bun.sleep(200);
  await ctx.shot(`${theme}-connect-account-bottom`);
  await checkMetricsDialogs(ctx, theme, (name) => ctx.shot(`${theme}-${name}`));
  await openSettings(ctx, "environments", "Machines");
  await checkEnvironments(ctx, theme);
  await page.goto(ctx.url("/settings/environment"));
  await page.waitFor(`window.location.pathname === "/settings/backend"`, 10_000);
  await Bun.sleep(400);
  check(`[${theme}] /settings/environment redirects to /settings/backend`, true);
  await ctx.shot(`${theme}-backend`);
};

export const CONNECT_ACCOUNT_SCENARIOS: ReadonlyArray<Scenario> = [
  {
    id: 82,
    name: "Connect and Environments settings",
    run: async (ctx) => {
      await ctx.page.resize(1440, 1200);
      await openSettings(ctx, "environments", "Sign in to link machines");
      await ctx.shot("obsidian-environments-signed-out");
      await signUp(ctx);
      await checkNav(ctx);
      await checkConnectPage(ctx);
      await checkAccountDialogs(ctx);
      await openSettings(ctx, "environments", "Machines");
      const linked = asRecord(await ctx.h.apiOk("GET", "/api/cloud/environments"), "environments");
      const local = records(linked.environments, "linked machines").find(
        (machine) => machine.hostname === hostname(),
      );
      if (!local) throw new Error("Connect did not register the local hostname.");
      const localName = getString(local, "name", "local machine");
      await ctx.page.waitFor(
        `document.body.textContent.includes(${js(localName)}) && document.body.textContent.includes("This machine")`,
        10_000,
      );
      const localUnpair = `Unpair ${localName}`;
      ctx.check(
        "Signing up links the local machine once without an Unpair button",
        (await ctx.page.eval(
          `document.body.textContent.includes("Link another machine to move work between them.") && !Array.from(document.querySelectorAll("button")).some(button => button.getAttribute("aria-label") === ${js(localUnpair)})`,
        )) === true,
      );
      await ctx.shot("obsidian-environments-auto-linked");
      const { pollSecret } = await linkMachine(ctx);
      await bringMachineOnline(ctx, pollSecret);
      await ctx.page.waitFor(
        `document.querySelector('[role="status"][aria-label="build-box"]')?.textContent === "Online"`,
        10_000,
      );
      for (const theme of THEMES) await shootTheme(ctx, theme);
      await setTheme(ctx, "obsidian");
    },
  },
];
