import { readFile } from "node:fs/promises";
import { expect, test } from "../helpers/scuttleFixture.ts";

const hud = new URL("../../apps/desktop/src-tauri/assets/voice-hud.html", import.meta.url);

test("the desktop voice overlay stays hidden until dictation starts and clears on idle", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 56 });
  await page.setContent(await readFile(hud, "utf8"));
  const pill = page.locator(".pill");
  await expect(pill).toBeAttached();
  await expect(pill).toBeHidden();

  await page.addScriptTag({ content: 'window.__updateVoiceHud({ phase: "recording" })' });
  await expect(pill).toBeVisible();
  await expect(pill).toContainText("Listening...");

  await page.addScriptTag({ content: 'window.__updateVoiceHud({ phase: "idle" })' });
  await expect(pill).toBeHidden();
});
