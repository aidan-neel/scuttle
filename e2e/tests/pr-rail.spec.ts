import { expect, test } from "../helpers/scuttleFixture.ts";
import { COMPOSER, typeInComposer, waitForIdleThread } from "../helpers/ui.ts";

test("PR links share the crew slot beside the agent conversation", async ({
  page,
  request,
  scuttle,
}) => {
  const base = "https://github.com/qa/ui/pull/";
  const modelSelection = {
    providerId: scuttle.providerId,
    providerKind: scuttle.providerKind,
    model: scuttle.modelSlug,
  };
  const created = await request.post(scuttle.serverUrl + "/api/agents", {
    data: { projectId: scuttle.projectId, name: "Crab", modelSelection, startOnboarding: false },
  });
  expect(created.ok()).toBeTruthy();
  const { id, primaryThreadId } = await created.json();
  const turn = await request.post(
    scuttle.serverUrl + "/api/threads/" + primaryThreadId + "/turns",
    { data: { prompt: "Review " + base + "42 and " + base + "43." } },
  );
  expect(turn.ok()).toBeTruthy();
  await waitForIdleThread(request, scuttle.serverUrl, primaryThreadId);
  await page.route("**/api/pull-requests/read", async (route) => {
    const { url } = route.request().postDataJSON();
    const number = Number(url.split("/").pop());
    await route.fulfill({
      json: {
        forge: "github",
        repo: "qa/ui",
        number,
        title: number === 42 ? "Keep the composer visible" : "Restore keyboard focus",
        url,
        state: "open",
        author: "alex",
        isDraft: false,
        headSha: "0000000",
        headBranch: "fix/composer-clearance",
        baseBranch: "main",
        mergeable: "mergeable",
        passedChecks: 17,
        failedChecks: 0,
        pendingChecks: 0,
        checks: [],
        comments: [],
        updatedAt: new Date(0).toISOString(),
      },
    });
  });
  await page.goto("/bots/" + id);
  const link = (number: number) => page.locator('a[href="' + base + number + '"]').first();
  const slot = page.locator(
    "[data-crew-rail-area] > section:has(" + COMPOSER + ") + [data-crew-rail-slot]",
  );
  const crew = slot.getByRole("complementary", { name: "Live crew" });
  const panel = slot.getByRole("complementary", { name: "Pull request" });
  await page.getByRole("button", { name: "Show live crew rail" }).click();
  await expect(crew).toBeVisible();
  await link(42).click();
  await expect(panel).toContainText("Keep the composer visible");
  await expect(crew).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await typeInComposer(page, "Draft");
  await link(43).click();
  await expect(panel).toContainText("Restore keyboard focus");
  await link(43).click();
  await expect(crew).toBeVisible();
  await page.getByRole("button", { name: "Close live crew rail" }).click();
  await expect(slot).toHaveCount(0);
  await link(42).click();
  await panel.getByRole("button", { name: "Close pull request" }).click();
  await expect(slot).toHaveCount(0);
  await link(42).click();
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(page.locator("[data-crew-rail-scrim]")).toBeVisible();
  await page.locator(COMPOSER).click();
  await expect(page.locator(COMPOSER)).toHaveText("Draft");
  await panel.getByRole("button", { name: "Close pull request" }).press("Escape");
  await expect(slot).toHaveCount(0);
});
