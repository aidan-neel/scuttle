import { createAgent } from "./fixtures.ts";
import { issueSheetSettled } from "./issueSheetKit.ts";
import { asRecord, getString, records } from "./json.ts";
import { encodePng } from "./png.ts";
import { js, type Scenario, type ScenarioContext, succeeds } from "./scenarioKit.ts";

const SHEET = "[data-issue-sheet]";
const EDITOR = `${SHEET} textarea[aria-label="Description"]`;
const THUMBNAILS = `${SHEET} button[aria-label^="Preview "] img`;
const PNG = encodePng(240, 160, [200, 120, 80]).toString("base64");

const sheetText = `document.querySelector(${js(SHEET)})?.textContent ?? ""`;

const thumbnailsLoaded = (count: number) =>
  `(() => { const imgs = [...document.querySelectorAll(${js(THUMBNAILS)})]; return imgs.length === ${count} && imgs.every((img) => img.complete && img.naturalWidth > 0); })()`;

const pasteInto = (ctx: ScenarioContext, fill: string) =>
  ctx.page.eval(`(() => {
    const data = new DataTransfer();
    ${fill}
    const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
    document.querySelector(${js(EDITOR)}).dispatchEvent(event);
    return event.defaultPrevented;
  })()`);

const pastePng = `const bytes = Uint8Array.from(atob(${js(PNG)}), (c) => c.charCodeAt(0));
    data.items.add(new File([bytes], "pasted.png", { type: "image/png" }));`;

const issueImagePaste: Scenario = {
  id: 66,
  name: "Pasting an image into an existing issue's description attaches it",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const agent = await createAgent(h, fx, "Paste Harbor");
    const issuesPath = `/api/agents/${agent.agentId}/issues`;
    const issue = asRecord(
      await h.apiOk("POST", issuesPath, {
        key: "PST-1",
        title: "Paste a screenshot here",
        description: "Original description",
      }),
      "issue",
    );
    const issueId = getString(issue, "id", "issue");
    const storedImages = async () => {
      const listed = records(await h.apiOk("GET", issuesPath), "issues");
      const stored = listed.find((candidate) => candidate.id === issueId);
      return stored?.attachments === undefined ? 0 : records(stored.attachments, "images").length;
    };

    await page.goto(ctx.url("/issues?issue=PST-1"));
    await page.waitFor(`(${sheetText}).includes("Original description")`, 10_000);
    await page.waitFor(issueSheetSettled, 3_000);
    await page.click(`${SHEET} [aria-label="Edit description"]`);
    const editing = await succeeds(page.waitFor(`document.querySelector(${js(EDITOR)}) !== null`));
    check("Clicking the description opens the editor", editing);
    if (!editing) return;

    const textPrevented = await pasteInto(ctx, `data.setData("text/plain", "more detail");`);
    check("A text paste is left to the browser", textPrevented === false, textPrevented);

    const imagePrevented = await pasteInto(ctx, pastePng);
    check("An image paste replaces the native paste", imagePrevented === true, imagePrevented);
    const shown = await succeeds(page.waitFor(thumbnailsLoaded(1), 10_000));
    check("The pasted image shows as a thumbnail on the issue", shown);
    check("The server stores one image on the issue", (await storedImages()) === 1);
    const draft = await page.eval(`document.querySelector(${js(EDITOR)})?.value`);
    check("The description draft keeps its text", draft === "Original description", draft);
    const logged = await succeeds(
      page.waitFor(`(${sheetText}).includes("Attached an image.")`, 10_000),
    );
    check("The activity feed records the attached image", logged);
    await ctx.shot("pasted-image");

    await page.goto(ctx.url("/issues?issue=PST-1"));
    const kept = await succeeds(page.waitFor(thumbnailsLoaded(1), 10_000));
    check("The image is still on the issue after a reload", kept);
  },
};

export const ISSUE_IMAGE_PASTE_SCENARIOS: ReadonlyArray<Scenario> = [issueImagePaste];
