import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import type { UploadedAttachment } from "@scuttle/contracts";
import type { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { SONNET_4_5 } from "../support/appRun.ts";
import { issueImageOps, useSharedApp } from "../support/sharedApp.ts";

describe("images of turns a rewind drops", () => {
  const app = useSharedApp("scuttle-rwimg-", {
    claudeTurn: async () => ({ finalText: "ok", usage: { inputTokens: 1, outputTokens: 1 } }),
  });
  const { run } = app;
  const { upload, createIssue, imagePath } = issueImageOps(app);
  const threads = <A, E>(
    use: (svc: ThreadService.ThreadService["Service"]) => Effect.Effect<A, E>,
  ) => run(Effect.flatMap(ThreadService.ThreadService, use));

  const asSent = ({ url: _url, ...image }: UploadedAttachment) => image;

  const settle = async (threadId: ThreadId, turnCount: number) => {
    for (let attempt = 0; attempt < 300; attempt++) {
      const { thread, turns } = await threads((svc) => svc.getDetail(threadId));
      const idle =
        thread.status.kind === "idle" && turns.every((turn) => turn.status !== "running");
      if (idle && turns.length === turnCount) return;
      await Bun.sleep(10);
    }
    throw new Error(`Thread ${threadId} did not settle at ${turnCount} turns.`);
  };

  const startWith = async (
    projectId: ProjectId,
    prompt: string,
    images: ReadonlyArray<UploadedAttachment>,
  ) => {
    const { thread } = await threads((svc) =>
      svc.create({
        projectId,
        prompt,
        attachments: images.map(asSent),
        runtime: "local",
        branch: "main",
        modelSelection: SONNET_4_5,
      }),
    );
    await settle(thread.id, 1);
    return thread.id;
  };

  const rewindToStart = (threadId: ThreadId) =>
    threads((svc) => svc.rewindThread(threadId, { checkpointOrdinal: 0, restoreFiles: false }));

  const stored = async (id: string) => {
    const { db } = await run(Sqlite.SqliteDatabase);
    const row = db.query("SELECT id FROM attachments WHERE id = ?").get(id);
    return { row: row !== null, file: NodeFS.existsSync(imagePath(id)) };
  };

  const gone = { row: false, file: false };
  const kept = { row: true, file: true };

  it("returns an attachment-only turn's image and keeps it so it can be resent", async () => {
    const { project } = await run(app.newProjectAgent("only"));
    const image = await upload();
    const threadId = await startWith(project.id, "", [image]);

    const result = await rewindToStart(threadId);

    expect(result.restoredPrompt).toBe("");
    expect(result.restoredAttachments).toEqual([asSent(image)]);
    expect(await stored(image.id)).toEqual(kept);

    await threads((svc) =>
      svc.sendTurn(threadId, { prompt: "", attachments: result.restoredAttachments }),
    );
    await settle(threadId, 1);
    const { turns } = await threads((svc) => svc.getDetail(threadId));
    expect(turns[0]?.attachments).toEqual([asSent(image)]);
    expect(await stored(image.id)).toEqual(kept);
  });

  it("deletes the images only later dropped turns used and keeps every other image", async () => {
    const { project, agent } = await run(app.newProjectAgent("two"));
    const [first, second, shared, onIssue, draft] = [
      await upload(),
      await upload(),
      await upload(),
      await upload(),
      await upload(),
    ];
    await createIssue(agent.id, { title: "Keeps image", attachmentIds: [onIssue.id] });
    await startWith(project.id, "Other thread", [shared]);
    const threadId = await startWith(project.id, "Look at this", [first]);
    await threads((svc) =>
      svc.sendTurn(threadId, {
        prompt: "And these",
        attachments: [second, shared, onIssue].map(asSent),
      }),
    );
    await settle(threadId, 2);

    const result = await rewindToStart(threadId);

    expect(result.restoredPrompt).toBe("Look at this");
    expect(result.restoredAttachments).toEqual([asSent(first)]);
    expect({
      first: await stored(first.id),
      second: await stored(second.id),
      shared: await stored(shared.id),
      onIssue: await stored(onIssue.id),
      draft: await stored(draft.id),
    }).toEqual({ first: kept, second: gone, shared: kept, onIssue: kept, draft: kept });
  });
});
