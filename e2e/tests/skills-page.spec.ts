import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "../helpers/scuttleFixture.ts";

const PERSONAL_SKILL = "release-notes";
const BUILT_IN_SKILL = "full-send";

const setSkillsEnabled = async (
  request: APIRequestContext,
  serverUrl: string,
  enabled: boolean,
) => {
  const response = await request.patch(`${serverUrl}/api/skill-settings`, { data: { enabled } });
  expect(response.ok()).toBe(true);
};

const createPersonalSkill = async (request: APIRequestContext, serverUrl: string) => {
  const response = await request.put(`${serverUrl}/api/skills/${PERSONAL_SKILL}`, {
    data: {
      content: `---\nname: ${PERSONAL_SKILL}\ndescription: Draft notes\n---\n\nWrite them.\n`,
    },
  });
  expect(response.ok()).toBe(true);
};

test.afterEach(async ({ request, scuttle }) => {
  // Turning skills off first would open the personal skill in the page as it is deleted.
  await request.delete(`${scuttle.serverUrl}/api/skills/${PERSONAL_SKILL}`);
  await setSkillsEnabled(request, scuttle.serverUrl, false);
});

test("the Skills page lists built-in skills only while skills are on, without a reload", async ({
  page,
  request,
  scuttle,
}) => {
  await setSkillsEnabled(request, scuttle.serverUrl, true);
  await createPersonalSkill(request, scuttle.serverUrl);
  await page.goto("/skills");
  const main = page.locator("main");
  const builtIn = main.getByRole("button", { name: `/${BUILT_IN_SKILL}` });
  const personal = main.getByRole("button", { name: `/${PERSONAL_SKILL}` });
  const openSkill = (id: string) => main.getByRole("heading", { name: `/${id}`, exact: true });
  await builtIn.click();
  await expect(openSkill(BUILT_IN_SKILL)).toBeVisible();

  await setSkillsEnabled(request, scuttle.serverUrl, false);

  await expect(builtIn).toHaveCount(0);
  await expect(personal).toBeVisible();
  await expect(openSkill(PERSONAL_SKILL)).toBeVisible();
  await expect(main.getByText("Write them.")).toBeVisible();

  const filter = main.getByPlaceholder("Filter skills");
  await filter.fill(BUILT_IN_SKILL);
  await expect(main.getByText("No matching skills.")).toBeVisible();
  await filter.fill("");

  await page.getByRole("tab", { name: "Invocations" }).click();
  await expect(main.getByRole("table").getByRole("button")).toHaveText([`/${PERSONAL_SKILL}`]);
  await page.getByRole("tab", { name: "Sync" }).click();
  await expect(main.getByText("1 personal, 1 total")).toBeVisible();
  await page.getByRole("tab", { name: "Skills", exact: true }).click();

  await setSkillsEnabled(request, scuttle.serverUrl, true);

  await expect(builtIn).toBeVisible();
  await expect(openSkill(BUILT_IN_SKILL)).toBeVisible();
});

test("the Skills page offers a new skill when skills are off and none are personal", async ({
  page,
  request,
  scuttle,
}) => {
  await setSkillsEnabled(request, scuttle.serverUrl, false);

  await page.goto("/skills");

  await expect(page.getByRole("heading", { name: "No skills yet" })).toBeVisible();
  await page.getByRole("button", { name: "New skill" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("Settings lists built-in skills only while its switch is on", async ({
  page,
  request,
  scuttle,
}) => {
  await setSkillsEnabled(request, scuttle.serverUrl, true);
  await createPersonalSkill(request, scuttle.serverUrl);
  await page.goto("/settings/skills");
  const useSkills = page.getByRole("switch", { name: "Use skills" });
  const rows = page.getByRole("group", { name: "Skills", exact: true }).getByRole("button");
  const builtIn = rows.filter({ hasText: `/scuttle:${BUILT_IN_SKILL}` });
  const viewer = page.getByRole("complementary", { name: /viewer$/ });
  await builtIn.click();
  await expect(viewer).toBeVisible();

  await useSkills.click();

  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(PERSONAL_SKILL);
  await expect(rows).toHaveAttribute("tabindex", "0");
  await expect(page.getByRole("heading", { name: "1 skill", exact: true })).toBeVisible();
  await expect(viewer).toHaveCount(0);

  const search = page.getByPlaceholder("Search skills");
  await search.fill(BUILT_IN_SKILL);
  await expect(page.getByText(`No skills match “${BUILT_IN_SKILL}”.`)).toBeVisible();
  await search.fill("");

  await useSkills.click();

  await expect(builtIn).toBeVisible();
  await expect(viewer).toHaveCount(0);
});

test("Settings says why the skill list is empty, but not before the settings load", async ({
  page,
  request,
  scuttle,
}) => {
  await setSkillsEnabled(request, scuttle.serverUrl, false);
  const emptyMessage = page.getByText("No personal skills yet. Scuttle's own skills are off.");
  const workspaceHeld = Promise.withResolvers<void>();
  await page.route("**/api/workspace", async (route) => {
    await workspaceHeld.promise;
    await route.continue();
  });

  await page.goto("/settings/skills");
  await expect(page.getByPlaceholder("Search skills")).toBeVisible();
  await expect(page.getByText(/^No (personal )?skills/)).toHaveCount(0);
  workspaceHeld.resolve();

  await expect(emptyMessage).toBeVisible();
  await expect(page.getByRole("heading", { name: "0 skills", exact: true })).toBeVisible();
});
