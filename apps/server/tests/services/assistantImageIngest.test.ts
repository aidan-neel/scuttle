import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import {
  type AssistantImageIngestInput,
  ingestAssistantImages,
} from "../../src/services/assistantImageIngest.ts";
import * as AttachmentService from "../../src/services/AttachmentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { readTurnFinalReport } from "../../src/services/turnQueries.ts";
import { until } from "../support/crewHarness.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { PNG_BYTES, taggedPng } from "../support/imageBytes.ts";
import { removeDir } from "../support/removeDir.ts";
import { CAN_LINK_FILES, linkDir } from "../support/platform.ts";

const STORED = /!\[([^\]]*)\]\(\/api\/attachments\/([0-9a-f-]{36})\)/g;

const makeRuntime = (root: string) =>
  ManagedRuntime.make(
    makeAppLayer({
      dbPath: ":memory:",
      dataDir: NodePath.join(root, "data"),
      worktreeRoot: NodePath.join(root, "worktrees"),
      seedCwdProject: false,
    }),
  );

describe("assistant image ingest", () => {
  let base = "";
  let root = "";
  let outside = "";
  let runtime: ReturnType<typeof makeRuntime>;

  beforeEach(() => {
    base = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-ingest-")),
    );
    root = NodePath.join(base, "work");
    outside = NodePath.join(base, "outside");
    NodeFS.mkdirSync(root);
    NodeFS.mkdirSync(outside);
    runtime = makeRuntime(base);
  });

  afterEach(async () => {
    await runtime.dispose();
    removeDir(base);
  });

  const write = (name: string, bytes: Uint8Array | string = taggedPng(name), dir = root) => {
    const path = NodePath.join(dir, name);
    NodeFS.writeFileSync(path, bytes);
    return path;
  };

  const ingest = async (markdown: string, extra: Partial<AssistantImageIngestInput> = {}) =>
    (
      await runtime.runPromise(
        Effect.flatMap(AttachmentService.AttachmentService, (svc) =>
          ingestAssistantImages({ markdown, cwd: root, roots: [root], ...extra }, svc.saveUpload),
        ),
      )
    ).markdown;

  const storedName = async (markdown: string) => {
    const id = [...markdown.matchAll(STORED)][0]?.[2] ?? "";
    const stored = await runtime.runPromise(
      Effect.flatMap(AttachmentService.AttachmentService, (svc) => svc.readAttachment(id)),
    );
    return stored.name;
  };

  it("stores absolute, relative, file://, and percent-encoded image paths", async () => {
    const shot = write("shot.png");
    write("my shot.png");
    for (const target of [
      shot,
      "shot.png",
      "./shot.png",
      NodeURL.pathToFileURL(shot).href,
      "my%20shot.png",
      "<my shot.png>",
    ]) {
      const markdown = await ingest(`Here it is: ![Shot](${target})`);
      expect(markdown).toMatch(/^Here it is: !\[Shot\]\(\/api\/attachments\/[0-9a-f-]{36}\)$/);
      expect(await storedName(markdown)).toBe(target.includes("my") ? "my shot.png" : "shot.png");
    }
  });

  it("stores every image of a reply once and leaves the text around them alone", async () => {
    write("a.png");
    write("b.png");
    const markdown = await ingest(
      "# Shots\n\n![A](a.png)\n\n- item ![B](b.png)\n\n| x |\n| - |\n| ![A2](a.png) |\n\nDone.",
    );
    const ids = [...markdown.matchAll(STORED)].map((match) => match[2]);
    expect(ids).toHaveLength(3);
    expect(ids[0]).toBe(ids[2]!);
    expect(markdown.replace(STORED, "IMG")).toBe(
      "# Shots\n\nIMG\n\n- item IMG\n\n| x |\n| - |\n| IMG |\n\nDone.",
    );
  });

  it("keeps alt text formatting and the title", async () => {
    write("a.png");
    expect(await ingest('![A \\[b\\] `c`](a.png "The title")')).toMatch(
      /^!\[A \\\[b\\\] c\]\(\/api\/attachments\/[0-9a-f-]{36} "The title"\)$/,
    );
  });

  it("leaves remote, stored, missing, and non-image targets untouched", async () => {
    write("secret.png", "API_KEY=abc");
    NodeFS.mkdirSync(NodePath.join(root, "dir.png"));
    for (const markdown of [
      "![Remote](https://example.com/a.png)",
      "![Remote](http://example.com/a.png)",
      "![Protocol-relative](//example.com/a.png)",
      "![Stored](/api/attachments/0b0e7c5e-7f0e-4a55-9a53-0f3f6f1f0a11)",
      "![Data](data:image/png;base64,AAAA)",
      "![Missing](gone.png)",
      "![Secret](secret.png)",
      "![Dir](dir.png)",
      "![Bad](file://%zz)",
      "![Empty]()",
    ]) {
      expect(await ingest(markdown)).toBe(markdown);
    }
  });

  it("leaves an image over the size limit untouched", async () => {
    const path = write("huge.png");
    NodeFS.truncateSync(path, AttachmentService.MAX_ATTACHMENT_BYTES + 1);
    expect(await ingest("![Huge](huge.png)")).toBe("![Huge](huge.png)");
  });

  it("leaves images outside the allowed directories untouched, even through a linked folder", async () => {
    const path = write("private.png", PNG_BYTES, outside);
    linkDir(outside, NodePath.join(root, "linked"));
    for (const target of [path, "../outside/private.png", "linked/private.png"]) {
      expect(await ingest(`![P](${target})`)).toBe(`![P](${target})`);
    }
  });

  it.skipIf(!CAN_LINK_FILES)("leaves a symlink to an image outside untouched", async () => {
    const path = write("private.png", PNG_BYTES, outside);
    NodeFS.symlinkSync(path, NodePath.join(root, "link.png"));
    expect(await ingest("![P](link.png)")).toBe("![P](link.png)");
  });

  it("ignores image syntax inside code", async () => {
    write("a.png");
    const code = "```md\n![A](a.png)\n```\n\nUse `![A](a.png)` like this: ";
    const markdown = await ingest(`${code}![A](a.png)`);
    expect(markdown.startsWith(code)).toBe(true);
    expect([...markdown.matchAll(STORED)]).toHaveLength(1);
  });

  it("rewrites the image after a CRLF code fence, not the sample inside it", async () => {
    write("a.png");
    const markdown = await ingest("```md\r\ntext\r\n![A](a.png)\r\n```\r\n\r\n![A](a.png)\r\n");
    expect(markdown.replace(STORED, "IMG")).toBe("```md\ntext\n![A](a.png)\n```\n\nIMG\n");
  });

  it("reuses a copy that is already stored", async () => {
    write("a.png");
    expect(await ingest("![A](a.png)", { findStored: () => "/api/attachments/known" })).toBe(
      "![A](/api/attachments/known)",
    );
  });

  it("rewrites a settled turn and its report, and shares the copy scuttle_send_image stored", async () => {
    const repo = makeTempGitRepo(base, "repo");
    const { deps, db, threads, project } = await runtime.runPromise(
      Effect.gen(function* () {
        const sqlite = yield* Sqlite.SqliteDatabase;
        sqlite.db.run("UPDATE provider_configs SET enabled = 1 WHERE id = 'claude'");
        return {
          deps: yield* buildScuttleMcpDeps,
          db: sqlite.db,
          threads: yield* ThreadService.ThreadService,
          project: yield* Effect.flatMap(ProjectService.ProjectService, (p) =>
            p.create({ path: repo }),
          ),
        };
      }),
    );
    write("sent.png", undefined, repo);
    write("pasted.png", undefined, repo);
    const reply = "![Sent](sent.png)\n\n![Pasted](pasted.png)";
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput) => {
        await deps.dispatchExtension(
          "scuttle_send_image",
          { path: "sent.png" },
          {
            threadId: input.mcpServer?.threadId ?? threadId,
            projectId: project.id,
            createdAt: 0,
            lastSeenAt: 0,
          },
        );
        input.emit({ kind: "assistant.delta", text: reply });
        return { finalText: reply };
      },
    );
    let threadId = "";
    try {
      const created = await runtime.runPromise(
        threads.create({
          projectId: project.id,
          prompt: "Show both",
          runtime: "local",
          branch: "main",
          modelSelection: {
            providerId: ProviderId.make("claude"),
            providerKind: "claude",
            model: "claude-sonnet-5-5",
          },
        }),
      );
      threadId = created.thread.id;
      const detail = () => runtime.runPromise(threads.getDetail(created.thread.id));
      await until(async () => (await detail()).turns[0]?.status === "completed");
      await until(async () => (await detail()).thread.status.kind === "idle");
      const turn = (await detail()).turns[0]!;
      const matches = [...turn.assistantMessage.matchAll(STORED)];
      expect(matches.map((match) => match[1])).toEqual(["Sent", "Pasted"]);
      expect(turn.assistantAttachments?.map((attachment) => attachment.id)).toEqual([
        matches[0]![2]!,
      ]);
      expect(readTurnFinalReport(db, turn.id)).toBe(turn.assistantMessage);
    } finally {
      spy.mockRestore();
    }
  });
});
