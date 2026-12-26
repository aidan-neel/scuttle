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

test.afterEach(async ({ request, scuttle }) => {
  await setSkillsEnabled(request, scuttle.serverUrl, false);
  await request.delete(`${scuttle.serverUrl}/api/skills/${PERSONAL_SKILL}`);
});

test("the Skills page lists built-in skills only while skills are on, without a reload", async ({
  page,
  request,
  scuttle,
}) => {
  await setSkillsEnabled(request, scuttle.serverUrl, true);
  const created = await request.put(`${scuttle.serverUrl}/api/skills/${PERSONAL_SKILL}`, {
    data: {
      content: `---\nname: ${PERSONAL_SKILL}\ndescription: Draft notes\n---\n\nWrite them.\n`,
    },
  });
  expect(created.ok()).toBe(true);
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
  await page.getByRole("tab", { name: "Fleet sync" }).click();
  await expect(main.getByText(/1 personal · 1 total/)).toBeVisible();
  await page.getByRole("tab", { name: "Skills", exact: true }).click();

  await setSkillsEnabled(request, scuttle.serverUrl, true);

  await expect(builtIn).toBeVisible();
  await expect(openSkill(BUILT_IN_SKILL)).toBeVisible();
});

test("the Skills page says why it is empty when skills are off and none are personal", async ({
  page,
  request,
  scuttle,
}) => {
  await setSkillsEnabled(request, scuttle.serverUrl, false);

  await page.goto("/skills");

  await expect(
    page.getByText("No personal skills yet. Scuttle's own skills are off in Settings."),
  ).toBeVisible();
});
