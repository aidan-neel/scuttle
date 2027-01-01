import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test } from "../helpers/scuttleFixture.ts";
import { openFromSearch, openHome } from "../helpers/ui.ts";

interface AgentSummary {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
}

const listAgents = async (
  request: APIRequestContext,
  serverUrl: string,
): Promise<ReadonlyArray<AgentSummary>> => {
  const response = await request.get(`${serverUrl}/api/agents`);
  expect(response.status()).toBe(200);
  const body: unknown = await response.json();
  if (!Array.isArray(body)) throw new Error("GET /api/agents did not return a list");

  return body.map((agent: unknown) => ({
    id: String(Reflect.get(Object(agent), "id")),
    name: String(Reflect.get(Object(agent), "name")),
    kind: String(Reflect.get(Object(agent), "kind")),
  }));
};

const removeAllAgents = async (request: APIRequestContext, serverUrl: string) => {
  for (const { id } of await listAgents(request, serverUrl)) {
    expect((await request.delete(`${serverUrl}/api/agents/${id}`)).ok()).toBe(true);
  }
};

const createDialog = (page: Page) => page.getByRole("dialog", { name: "Create an agent" });

const createOrchestrator = async (page: Page, name: string) => {
  const dialog = createDialog(page);
  await dialog.getByRole("radio", { name: /^Orchestrator/ }).click();
  await expect(dialog.getByRole("button", { name: /^Project:/ })).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "Agent name" }).fill(name);
  await dialog.getByRole("button", { name: "Create agent" }).click();
  await page.waitForURL(/\/bots\/[^/]+$/);
  await expect(dialog).toBeHidden();
};

// A worker's tests share one server, and an earlier spec may have left agents on it.
test.beforeEach(({ request, scuttle }) => removeAllAgents(request, scuttle.serverUrl));
test.afterEach(({ request, scuttle }) => removeAllAgents(request, scuttle.serverUrl));

test("with no agents, the sidebar and Automations each offer to create one", async ({ page }) => {
  await openHome(page);
  const main = page.getByRole("main");
  const rail = page.locator("[data-sidebar-rail]");
  await expect(main.getByRole("button", { name: "Create an agent" })).toHaveCount(0);

  await rail.getByRole("button", { name: "Create an agent" }).click();
  await expect(createDialog(page).getByRole("radio", { name: /^Project agent/ })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(createDialog(page)).toBeHidden();

  await openFromSearch(page, "Automations");
  await expect(main.getByText("No agents yet")).toBeVisible();
  await main.getByRole("button", { name: "Create agent" }).click();
  await expect(createDialog(page)).toBeVisible();
});

test("several orchestrators can be created, picked on New thread and removed for good", async ({
  page,
  request,
  scuttle,
}) => {
  await openHome(page);
  await page
    .locator("[data-sidebar-rail]")
    .getByRole("button", { name: "Create an agent" })
    .click();
  await createOrchestrator(page, "Harbor");
  await page.getByRole("button", { name: "New agent" }).click();
  await createOrchestrator(page, "Beacon");

  const created = await listAgents(request, scuttle.serverUrl);
  expect(created.map(({ kind }) => kind)).toEqual(["orchestrator", "orchestrator"]);
  expect(created.map(({ name }) => name).toSorted()).toEqual(["Beacon", "Harbor"]);

  await page.locator("[data-sidebar-logo]").or(page.locator('a[href="/"]')).first().click();
  await page.getByRole("button", { name: "Project: Harbor" }).click();
  await page.getByRole("menuitemradio", { name: "Beacon" }).click();
  await expect(page.getByRole("button", { name: "Project: Beacon" })).toBeVisible();

  const rows = page.locator("[data-agent-row]");
  await rows.filter({ hasText: "Harbor" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove agent" }).click();
  await page.getByRole("button", { name: "Remove agent" }).click();
  await expect(rows).toHaveCount(1);
  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Beacon");
});
