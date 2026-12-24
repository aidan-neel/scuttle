import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { cleanCommentBody } from "../../src/services/prWatch/prCommentBody.ts";
import { hasCiConfig } from "../../src/services/prWatch/prWatchCreateInfo.ts";
import * as Effect from "effect/Effect";
import { makeGhPr, PR_URL, THREAD_ID, withHarness } from "../support/prWatchHarness.ts";
import { removeDir } from "../support/removeDir.ts";

const reply = (stdout: string) => (argv: ReadonlyArray<string>) => ({
  exitCode: 0,
  stdout: argv[1] === "api" ? "[]" : stdout,
});

describe("adding a PR watch", () => {
  it("fills the title and warns when a checks watch can never settle", async () => {
    await withHarness(reply(makeGhPr({ statusCheckRollup: [] })), async ({ run, svc }) => {
      const created = await run(svc.watch({ threadId: THREAD_ID, url: PR_URL }));
      expect(created.title).toBe("feat: add PR watch");
      expect(created.warning).toContain('Use `until: "merged"`');
      expect(created.lastSnapshot).toBeUndefined();
      const listed = await run(svc.listWatches(THREAD_ID));
      expect(listed[0]?.title).toBe("feat: add PR watch");
    });
  });

  it("does not warn when checks exist or the watch waits for the merge", async () => {
    await withHarness(reply(makeGhPr()), async ({ run, svc }) => {
      const created = await run(svc.watch({ threadId: THREAD_ID, url: PR_URL }));
      expect(created.warning).toBeUndefined();
    });
    await withHarness(reply(makeGhPr({ statusCheckRollup: [] })), async ({ run, svc }) => {
      const created = await run(svc.watch({ threadId: THREAD_ID, url: PR_URL, until: "merged" }));
      expect(created.warning).toBeUndefined();
    });
  });

  it("still adds the watch when the first lookup fails", async () => {
    await withHarness(
      () => ({ exitCode: 1, stdout: "", stderr: "gh: not logged in" }),
      async ({ run, svc }) => {
        const created = await run(Effect.orDie(svc.watch({ threadId: THREAD_ID, url: PR_URL })));
        expect(created).toMatchObject({ status: "watching", title: "" });
        expect(created.warning).toBeUndefined();
      },
    );
  });

  it("detects workflow files as CI config", () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-ci-"));
    try {
      expect(hasCiConfig(root, "github")).toBe(false);
      NodeFS.mkdirSync(NodePath.join(root, ".github", "workflows"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(root, ".github", "workflows", "ci.yml"), "on: push\n");
      expect(hasCiConfig(root, "github")).toBe(true);
      expect(hasCiConfig(root, "gitlab")).toBe(false);
    } finally {
      removeDir(root);
    }
  });
});

describe("cleanCommentBody", () => {
  it("drops hidden markers and bot boilerplate but keeps the finding", () => {
    const body = [
      "<!-- generated -->",
      "Potential null dereference.",
      "<!-- tips_start -->",
      "Share this review",
      "<!-- tips_end -->",
    ].join("\n\n");
    expect(cleanCommentBody(body)).toBe("Potential null dereference.");
  });

  it("keeps HTML comments quoted inside code fences", () => {
    const body = "Remove this:\n```html\n<!-- debug -->\n```";
    expect(cleanCommentBody(body)).toBe(body);
  });

  it("truncates very long bodies and says so", () => {
    const cleaned = cleanCommentBody("x".repeat(5_000));
    expect(cleaned.length).toBeLessThan(4_200);
    expect(cleaned).toContain("[truncated 1000 characters");
  });
});
