import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import type { APIRequestContext } from "@playwright/test";
import type { SkillsHubStatus } from "../../packages/contracts/src/index.ts";
import { expect, test } from "../helpers/scuttleFixture.ts";

const OWN_TEXT = [
  "# My rules",
  "",
  "<!-- BEGIN astack: managed by ~/astack/setup. Edits inside this block are overwritten. -->",
  "astack text",
  "<!-- END astack -->",
  "",
].join("\n");

const claudeInstructionsFile = async (request: APIRequestContext, serverUrl: string) => {
  const response = await request.get(`${serverUrl}/api/skills-hub/status`);
  const status: SkillsHubStatus = await response.json();
  const standards = status.harnesses.find(({ id }) => id === "claude")?.standards;
  if (standards === undefined || standards.kind === "unsupported") {
    throw new Error("The hub reports no Claude Code instructions file.");
  }
  // This test writes the file, so it must never be the developer's own.
  expect(standards.path).toContain("scuttle-e2e-");
  return standards.path;
};

test("instructions reach a harness file only after a yes, and leave it as it was", async ({
  page,
  request,
  scuttle,
}) => {
  const file = await claudeInstructionsFile(request, scuttle.serverUrl);
  const contents = () => NodeFS.readFile(file, "utf8");
  await NodeFS.mkdir(NodePath.dirname(file), { recursive: true });
  await NodeFS.writeFile(file, OWN_TEXT);

  await page.goto("/skills?view=instructions");
  await page.getByRole("textbox", { name: "Standards" }).fill("Ask before you delete.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Claude/ }).click();
  await page.getByRole("switch", { name: "Use Claude instructions" }).click();
  await expect(page.getByRole("button", { name: /^Claude.*On$/ })).toBeVisible();

  await page.getByRole("tab", { name: /^Sync/ }).click();
  const syncing = page.getByRole("switch", { name: "Sync instructions to harnesses" });
  await syncing.click();
  await expect(page.getByRole("dialog")).toContainText(file);
  expect(await contents()).toBe(OWN_TEXT);

  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(syncing).toBeChecked();
  const synced = await contents();
  expect(synced.startsWith(OWN_TEXT)).toBe(true);
  expect(synced).toContain("Ask before you delete.");
  expect(synced).toContain("Claude model-specific instructions");

  await syncing.click();
  await expect(syncing).not.toBeChecked();
  expect(await contents()).toBe(OWN_TEXT);
});

test("an unsaved instruction survives a look at another view", async ({ page }) => {
  await page.goto("/skills?view=instructions");
  await page.getByRole("button", { name: /^Codex/ }).click();
  const editor = page.getByRole("textbox", { name: "Codex" });
  await editor.fill("Half a thought");

  await page.getByRole("tab", { name: "Skills", exact: true }).click();
  await expect(page).toHaveURL(/\/skills$/);
  await page.getByRole("tab", { name: "Instructions" }).click();
  await page.getByRole("button", { name: /^Codex/ }).click();

  await expect(editor).toHaveValue("Half a thought");
});
