import * as NodePath from "node:path";
import { createProject, initGitRepo } from "./fixtures.ts";
import { asRecord, records } from "./json.ts";
import { js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const DIALOG = '[role="dialog"]';
const PREFERENCES = "scuttle.preferences.v1";
const THEMES = ["obsidian", "daylight"] as const;

const clickText = async (ctx: ScenarioContext, selector: string, text: string) => {
  const picked = await ctx.page.pick(selector, { text, exact: true });
  if (picked === null) throw new Error(`No ${selector} reads "${text}".`);
  await ctx.page.click(picked);
};

const waitForText = (ctx: ScenarioContext, text: string) =>
  ctx.page.waitFor(`document.body.textContent.includes(${js(text)})`, 15_000);

const openProjectsSettings = async (ctx: ScenarioContext, theme: string) => {
  await ctx.page.goto(ctx.url("/settings/projects"));
  await waitForText(ctx, "Add project");
  const saved = await ctx.page.eval(`localStorage.getItem(${js(PREFERENCES)}) ?? "{}"`);
  const next = { ...asRecord(JSON.parse(String(saved)), "preferences"), theme };
  await ctx.page.eval(`localStorage.setItem(${js(PREFERENCES)}, ${js(JSON.stringify(next))})`);
  await ctx.page.goto(ctx.url("/settings/projects"));
  await waitForText(ctx, "Not installed");
  await Bun.sleep(400);
};

const seedProjects = async (ctx: ScenarioContext) => {
  const { h, check } = ctx;
  await h.apiOk("POST", "/api/cloud/signin/password", {
    mode: "sign-up",
    email: "ada@example.com",
    password: "analytical-engine-1",
    name: "Ada Lovelace",
  });
  const obsidian = initGitRepo(NodePath.join(h.homeDir, "code", "obsidian"));
  Bun.spawnSync(["git", "remote", "add", "origin", "https://github.com/acme/obsidian.git"], {
    cwd: obsidian,
  });
  await createProject(h, obsidian);
  await h.apiOk("POST", "/api/cloud/projects", { repoUrl: "acme/daylight", sync: true });

  const view = asRecord(await h.apiOk("GET", "/api/cloud/projects"), "cloud projects");
  const statuses = records(view.entries, "entries").map((entry) => entry.status);
  check(
    "Sync lists the local repo as installed and the added repo as available",
    JSON.stringify(statuses) === '["available","installed"]',
    view,
  );
};

const shootTheme = async (ctx: ScenarioContext, theme: string) => {
  const { page, check } = ctx;
  await openProjectsSettings(ctx, theme);
  await clickText(ctx, "button", "Install on this machine");
  await page.waitForSelector('input[aria-label="Folder to clone daylight into"]', 5_000);
  const folder = await page.eval(
    `document.querySelector('input[aria-label="Folder to clone daylight into"]')?.value ?? ""`,
  );
  check(
    `[${theme}] Install suggests a folder beside the existing project`,
    String(folder).endsWith(NodePath.join("/code", "daylight")),
    folder,
  );
  await ctx.shot(`${theme}-settings-cloud-projects`);

  await clickText(ctx, "button", "Add project");
  await page.waitForSelector(DIALOG, 5_000);
  await clickText(ctx, '[role="radio"]', "Scuttle Connect");
  await page.waitFor(
    `document.querySelector(${js(DIALOG)})?.textContent?.includes("acme/daylight") === true`,
    10_000,
  );
  check(
    `[${theme}] The Scuttle Connect tab lists only projects missing from this machine`,
    (await page.count(`${DIALOG} [role="option"]`)) === 1,
  );
  await Bun.sleep(300);
  await ctx.shot(`${theme}-add-project-connect`);

  await clickText(ctx, '[role="radio"]', "Git URL");
  await page.waitForSelector(`${DIALOG} input[placeholder^="https://github.com"]`, 5_000);
  await page.focus(`${DIALOG} input[placeholder^="https://github.com"]`);
  await page.type("acme/beacon");
  await page.waitFor(
    `document.querySelector(${js(DIALOG)})?.textContent?.includes("acme/beacon") === true`,
    5_000,
  );
  await Bun.sleep(300);
  await ctx.shot(`${theme}-add-project-git-url`);
  await page.press("Escape");
  await page.waitForGone(DIALOG, 5_000);
};

export const CLOUD_PROJECT_SCENARIOS: ReadonlyArray<Scenario> = [
  {
    id: 93,
    name: "Cloud project sync and install",
    run: async (ctx) => {
      await ctx.page.resize(1440, 1000);
      await seedProjects(ctx);
      for (const theme of THEMES) await shootTheme(ctx, theme);
    },
  },
];
