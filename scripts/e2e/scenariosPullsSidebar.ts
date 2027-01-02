import type { Scenario } from "./scenarioKit.ts";

const pullsRedirect: Scenario = {
  id: 81,
  name: "The pull requests page is off and redirects home",
  run: async ({ page, url, check }) => {
    await page.goto(url("/pulls?pr=project%3A42"));
    await page.waitForSelector("[data-composer-input]", 20_000);
    check(
      "/pulls lands on the home page",
      (await page.eval("location.pathname + location.search")) === "/",
    );
    await page.waitForSelector('nav[aria-label="Pages"] a', 10_000);
    check("Nothing links to /pulls", (await page.count('a[href^="/pulls"]')) === 0);
  },
};

export const PULLS_SIDEBAR_SCENARIOS: ReadonlyArray<Scenario> = [pullsRedirect];
