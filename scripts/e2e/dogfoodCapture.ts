import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { Driver, type Page } from "./cdpDriver.ts";
import type { Harness } from "./harness.ts";
import { asRecord, getString, records } from "./json.ts";

const PR_ANCHOR = 'a[href*="/pull/"]';
const HOVER_TARGET = "[data-e2e-hover]";

const describeError = (err: unknown) => (err instanceof Error ? err.message : String(err));

interface HoverRecord {
  readonly page: string;
  readonly links: ReadonlyArray<string>;
  readonly card: string | null;
}

const visiblePrLinks = async (page: Page): Promise<ReadonlyArray<string>> => {
  const found = await page.eval(`(() => {
    const links = [...document.querySelectorAll(${JSON.stringify(PR_ANCHOR)})]
      .filter((el) => el.getBoundingClientRect().width > 0);
    document.querySelectorAll("[data-e2e-hover]").forEach((el) => el.removeAttribute("data-e2e-hover"));
    const target = links.at(-1);
    if (target) {
      target.scrollIntoView({ block: "center" });
      target.setAttribute("data-e2e-hover", "1");
    }
    return links.map((el) => el.getAttribute("href") + " :: " + el.textContent);
  })()`);
  return Array.isArray(found) ? found.map(String) : [];
};

const popupText = `[...document.querySelectorAll("[data-open]")]
  .map((el) => el.textContent ?? "")
  .find((text) => /[\\w.-]+\\/[\\w.-]+/.test(text) && /#\\d+/.test(text)) ?? ""`;

const hoverPrLink = async (page: Page, name: string, outDir: string): Promise<HoverRecord> => {
  const links = await visiblePrLinks(page);
  if (links.length === 0) return { page: name, links, card: null };
  await Bun.sleep(500);
  await page.hover(HOVER_TARGET);
  const settled = `(() => { const t = ${popupText}; return t !== "" && !t.includes("Loading details"); })()`;
  await page.waitFor(settled, 20_000).catch(() => undefined);
  await Bun.sleep(400);
  await page.screenshot(NodePath.join(outDir, "screens", `${name}-pr-hover.png`));
  const card = String(await page.eval(popupText));
  await page.moveAway();
  await Bun.sleep(400);
  return { page: name, links, card };
};

const captureGitPopover = async (page: Page, name: string, outDir: string) => {
  const trigger = 'button[aria-label^="Git:"]';
  if (!(await page.exists(trigger))) return;
  await page.click(trigger);
  await page.waitFor(`document.querySelector('[role="tab"]') !== null`, 10_000);
  const tab = await page.pick('[role="tab"]', { text: "Pull requests" });
  if (tab !== null) await page.click(tab);
  await Bun.sleep(4_000);
  await page.screenshot(NodePath.join(outDir, "screens", `${name}-pr-watch.png`));
  await page.press("Escape");
  await Bun.sleep(300);
};

export interface CaptureInput {
  readonly h: Harness;
  readonly outDir: string;
  readonly agentId: string;
  readonly childThreadIds: ReadonlyArray<string>;
  readonly log: (line: string) => void;
}

export const captureDogfoodScreens = async (
  input: CaptureInput,
): Promise<ReadonlyArray<string>> => {
  const { h, outDir, log } = input;
  if (h.webUrl === null || Driver.available() === null) return [];
  const issues = records(await h.apiOk("GET", `/api/agents/${input.agentId}/issues`), "issues").map(
    (issue) => getString(asRecord(issue, "issue"), "key"),
  );
  const threadPages = input.childThreadIds.map((id, i): readonly [string, string] => [
    `worker-${i + 1}`,
    `/threads/${id}`,
  ]);
  const pages: ReadonlyArray<readonly [string, string]> = [
    ["agent", `/agents/${input.agentId}`],
    ...threadPages,
    ["issues", "/issues"],
    ...issues
      .slice(0, 3)
      .map((key): readonly [string, string] => [`issue-${key}`, `/issues?issue=${key}`]),
  ];
  const driver = Driver.launch();
  const errors: string[] = [];
  const hovers: HoverRecord[] = [];
  try {
    const page = await driver.newPage();
    for (const [name, path] of pages) {
      try {
        await page.goto(`${h.webUrl}${path}`);
        await Bun.sleep(2_500);
        await page.screenshot(NodePath.join(outDir, "screens", `${name}.png`));
        hovers.push(await hoverPrLink(page, name, outDir));
        if (name === "agent" || name.startsWith("worker-")) {
          await captureGitPopover(page, name, outDir);
        }
      } catch (err) {
        errors.push(`capture ${name} failed: ${describeError(err)}`);
      }
    }
    errors.push(
      ...page.consoleErrors(),
      ...page.diagnostics.network.map((f) => `${f.method} ${f.url} ${f.reason}`),
    );
  } catch (err) {
    log(`screenshot capture failed: ${describeError(err)}`);
  } finally {
    await driver.close();
    NodeFS.writeFileSync(
      NodePath.join(outDir, "hovers.json"),
      `${JSON.stringify(hovers, null, 2)}\n`,
    );
  }
  return errors;
};
