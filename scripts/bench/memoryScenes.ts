import { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { CdpPageHandle } from "../../apps/server/src/services/browser/CdpBrowserEngine.ts";
import type { Harness } from "../e2e/harness.ts";
import { encodePngPixels } from "../e2e/png.ts";
import { createThread, setupFixture, waitForIdle } from "../e2e/fixtures.ts";
import { seedMemoryThreads, streamedReply } from "./memorySeed.ts";

export interface SceneContext {
  readonly h: Harness;
  readonly handle: CdpPageHandle;
  readonly passes: number;
  readonly sample: (step: string) => Promise<void>;
  /** Notes the highest renderer and GPU use between two samples. */
  readonly watchPeak: () => void;
}

const withDatabase = <A>(h: Harness, use: (db: Database) => A): A => {
  const db = new Database(h.dbPath);
  try {
    db.run("PRAGMA busy_timeout = 5000");
    return use(db);
  } finally {
    db.close();
  }
};

const open = async ({ handle }: SceneContext, path: string) => {
  await handle.evaluate(
    `(() => { history.pushState({}, "", ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent("popstate")); })()`,
  );
  await Bun.sleep(900);
};

const home = async (ctx: SceneContext) => {
  await ctx.handle.navigate(`${ctx.h.webUrl}/`, 30_000);
  await Bun.sleep(4_000);
  await ctx.sample("home");
};

/** Real wheel events: a scripted scrollTop is undone by the view following the end of the thread. */
const scrollUp = async (ctx: SceneContext, by: number, steps: number) => {
  for (let step = 0; step < steps; step += 1) {
    await ctx.handle.cdp.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: 860,
      y: 400,
      deltaX: 0,
      deltaY: -by,
    });
    await Bun.sleep(300);
    ctx.watchPeak();
  }
};

const threads = async (ctx: SceneContext) => {
  const { longThreads } = withDatabase(ctx.h, (db) =>
    seedMemoryThreads(db, ctx.h.tempRoot, { long: 12, short: 48, turns: 120 }),
  );
  await home(ctx);
  await open(ctx, `/threads/${longThreads[0]}`);
  await Bun.sleep(1_500);
  await ctx.sample("one long thread");
  for (let pass = 1; pass <= ctx.passes; pass += 1) {
    for (const id of longThreads) await open(ctx, `/threads/${id}`);
    await ctx.sample(`12 threads, pass ${pass}`);
  }
  await open(ctx, "/");
  await Bun.sleep(4_000);
  await ctx.sample("back home");
  await Bun.sleep(30_000);
  await ctx.sample("back home, idle");
};

/** A long reply that streams into view, after a thread's worth of earlier ones. */
const stream = async (ctx: SceneContext) => {
  const { h } = ctx;
  const fx = await setupFixture(h);
  const reply = NodePath.join(h.tempRoot, "reply.md");
  NodeFS.writeFileSync(reply, streamedReply(1_700));
  const threadId = await createThread(h, fx, "Hello [silent]");
  await waitForIdle(h, threadId);
  await home(ctx);
  await open(ctx, `/threads/${threadId}`);
  await ctx.sample("before the reply");
  await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: `[stream:${reply}]` });
  for (let part = 1; part <= 4; part += 1) {
    for (let tick = 0; tick < 10; tick += 1) {
      await Bun.sleep(1_000);
      ctx.watchPeak();
    }
    await ctx.sample(`streaming, ${part}0 s`);
  }
  await waitForIdle(h, threadId, 60_000);
  await Bun.sleep(2_000);
  await ctx.sample("settled");
};

/** A reader who goes back to the start of one long thread and returns to its end. */
const scroll = async (ctx: SceneContext) => {
  const { longThreads } = withDatabase(ctx.h, (db) =>
    seedMemoryThreads(db, ctx.h.tempRoot, { long: 1, short: 8, turns: 120 }),
  );
  await home(ctx);
  await open(ctx, `/threads/${longThreads[0]}`);
  await Bun.sleep(1_500);
  await ctx.sample("one long thread");
  await scrollUp(ctx, 4_000, 30);
  await ctx.sample("scrolled to the start");
  await scrollUp(ctx, -60_000, 5);
  await Bun.sleep(12_000);
  await ctx.sample("back at the end, idle");
};

const screenshot = (seed: number): Buffer => {
  const width = 2560;
  const height = 1440;
  const pixels = new Uint8Array(width * height * 3);
  for (let index = 0; index < pixels.length; index += 1)
    pixels[index] = ((index >> 7) * (31 + seed)) & 255;
  return encodePngPixels(width, height, pixels);
};

/** A thread whose turns each carry one uploaded screenshot and one shown from the workspace. */
const images = async (ctx: SceneContext) => {
  const { h } = ctx;
  const { longThreads } = withDatabase(h, (db) =>
    seedMemoryThreads(db, h.tempRoot, { long: 1, short: 8, turns: 24 }),
  );
  const uploads: string[] = [];
  for (let index = 0; index < 24; index += 1) {
    const png = screenshot(index);
    NodeFS.writeFileSync(NodePath.join(h.tempRoot, `shot-${index}.png`), png);
    const form = new FormData();
    form.append("file", new File([png], `upload-${index}.png`, { type: "image/png" }));
    const response = await fetch(`${h.webUrl}/api/attachments`, {
      method: "POST",
      headers: h.authHeaders,
      body: form,
    });
    if (!response.ok) throw new Error(`Upload failed: ${await response.text()}`);
    uploads.push(
      JSON.stringify([await response.json()].flatMap((body) => body.attachment ?? body)),
    );
  }
  withDatabase(h, (db) => {
    for (const [seq, attachments] of uploads.entries())
      db.query(
        `UPDATE turns SET attachments_json = ?1, assistant_message = assistant_message || ?2
         WHERE thread_id = ?3 AND seq = ?4`,
      ).run(attachments, `\n\n![Screen](shot-${seq}.png)`, longThreads[0]!, seq);
  });
  await home(ctx);
  await open(ctx, `/threads/${longThreads[0]}`);
  await Bun.sleep(1_500);
  await ctx.sample("screenshots thread");
  await scrollUp(ctx, 700, 70);
  await ctx.sample("scrolled through");
  const shown = await ctx.handle.evaluate<string>(
    `JSON.stringify([...document.images].filter((el) => /attachments|local-image/.test(el.src)).slice(0, 4).map((el) => [el.naturalWidth, el.clientWidth]))`,
  );
  console.log(`images shown (natural, css width): ${shown}`);
  await open(ctx, "/");
  await Bun.sleep(8_000);
  await ctx.sample("back home");
};

export const SCENES: Readonly<Record<string, (ctx: SceneContext) => Promise<void>>> = {
  home,
  threads,
  scroll,
  images,
  stream,
};
