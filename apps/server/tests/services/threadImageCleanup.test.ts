import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import type { UploadedAttachment } from "@scuttle/contracts";
import type { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { removeProjectCascade } from "../../src/services/projectRemoval.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { SONNET_4_5 } from "../support/appRun.ts";
import { issueImageOps, useSharedApp } from "../support/sharedApp.ts";

describe("images of deleted threads", () => {
  let reply = "ok";
  const app = useSharedApp("scuttle-timg-", {
    claudeTurn: async () => ({ finalText: reply, usage: { inputTokens: 1, outputTokens: 1 } }),
  });
  const { run } = app;
  const { upload, createIssue, imagePath } = issueImageOps(app);

  const asSent = ({ url: _url, ...image }: UploadedAttachment) => image;

  const sendImages = async (projectId: ProjectId, images: ReadonlyArray<UploadedAttachment>) => {
    const { thread } = await run(
      Effect.flatMap(ThreadService.ThreadService, (threads) =>
        threads.create({
          projectId,
          prompt: "Look at these",
          attachments: images.map(asSent),
          runtime: "local",
          branch: "main",
          modelSelection: SONNET_4_5,
        }),
      ),
    );
    for (let attempt = 0; attempt < 300; attempt++) {
      const { turns } = await run(
        Effect.flatMap(ThreadService.ThreadService, (threads) => threads.getDetail(thread.id)),
      );
      if (turns.length > 0 && turns.every((turn) => turn.status !== "running")) return thread.id;
      await Bun.sleep(10);
    }
    throw new Error("The image turn did not settle.");
  };

  const removeThread = (threadId: ThreadId) =>
    run(Effect.flatMap(ThreadService.ThreadService, (threads) => threads.remove(threadId)));

  const stored = async (id: string) => {
    const { db } = await run(Sqlite.SqliteDatabase);
    const row = db.query("SELECT id FROM attachments WHERE id = ?").get(id);
    return { row: row !== null, file: NodeFS.existsSync(imagePath(id)) };
  };

  const gone = { row: false, file: false };
  const kept = { row: true, file: true };

  it("deletes the row and file of an image a deleted thread sent or linked", async () => {
    const { project } = await run(app.newProjectAgent("one"));
    const [sent, linked] = [await upload(), await upload()];
    reply = `Here it is: ![shot](/api/attachments/${linked.id})`;
    const threadId = await sendImages(project.id, [sent]);
    reply = "ok";
    expect([await stored(sent.id), await stored(linked.id)]).toEqual([kept, kept]);

    await removeThread(threadId);

    expect([await stored(sent.id), await stored(linked.id)]).toEqual([gone, gone]);
  });

  it("keeps a draft upload and images another thread or issue still shows", async () => {
    const { project, agent } = await run(app.newProjectAgent("two"));
    const [draft, shared, onIssue, own] = [
      await upload(),
      await upload(),
      await upload(),
      await upload(),
    ];
    await createIssue(agent.id, { title: "Keeps image", attachmentIds: [onIssue.id] });
    const deleted = await sendImages(project.id, [shared, onIssue, own]);
    await sendImages(project.id, [shared]);

    await removeThread(deleted);

    expect([
      await stored(draft.id),
      await stored(shared.id),
      await stored(onIssue.id),
      await stored(own.id),
    ]).toEqual([kept, kept, kept, gone]);
  });

  const removeProject = {
    cascade: removeProjectCascade,
    direct: (projectId: ProjectId) =>
      Effect.flatMap(ProjectService.ProjectService, (projects) => projects.remove(projectId)),
  };

  it.each(["cascade", "direct"] as const)(
    "deletes the images of every thread when its project is removed (%s)",
    async (path) => {
      const { project } = await run(app.newProjectAgent(path));
      const draft = await upload();
      const [first, second] = [await upload(), await upload()];
      await sendImages(project.id, [first]);
      await sendImages(project.id, [second]);

      await run(removeProject[path](project.id));

      expect([await stored(first.id), await stored(second.id), await stored(draft.id)]).toEqual([
        gone,
        gone,
        kept,
      ]);
    },
  );

  it("deletes the thread and the image row when the image file is already gone", async () => {
    const { project } = await run(app.newProjectAgent("four"));
    const image = await upload();
    const threadId = await sendImages(project.id, [image]);
    NodeFS.rmSync(imagePath(image.id));

    await removeThread(threadId);

    expect(await stored(image.id)).toEqual(gone);
    const threads = await run(Effect.flatMap(ThreadService.ThreadService, (t) => t.list()));
    expect(threads.some((thread) => thread.id === threadId)).toBe(false);
  });
});
