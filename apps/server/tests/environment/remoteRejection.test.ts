import { expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeMcpTool } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import { ThreadService } from "../../src/services/ThreadService.ts";
import { SONNET_4_5 } from "../support/appRun.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { signedInFetch } from "../support/signedIn.ts";
import { bId, twoServerHarness } from "./twoServerHarness.ts";

const setup = async () => {
  const root = mkdtempSync(join(tmpdir(), "scuttle-rejection-"));
  const repo = makeTempGitRepo(root, "widgets");
  Bun.spawnSync(["git", "remote", "add", "origin", "https://github.com/acme/widgets.git"], {
    cwd: repo,
  });
  const harness = await twoServerHarness();
  const run = harness.a.runtime.runPromise;
  const project = await run((await run(ProjectService)).create({ path: repo, name: "widgets" }));
  const parent = await run(
    (await run(ThreadService)).createIdle({
      projectId: project.id,
      title: "Lead",
      modelSelection: SONNET_4_5,
      runtime: "local",
      branch: "main",
    }),
  );
  const deps = await run(buildScuttleMcpDeps);
  const session = { threadId: parent.id, projectId: project.id, createdAt: 0, lastSeenAt: 0 };

  return {
    root,
    /** Adds a project to the linked machine and returns its folder there. */
    addRemoteProject: async () => {
      const path = makeTempGitRepo(root, "remote-widgets");
      const response = await signedInFetch(harness.b)(`${harness.b.url}/api/projects`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path, name: "remote-widgets" }),
      });
      if (!response.ok) throw new Error(await response.text());
      return path;
    },
    delegate: (args: Record<string, unknown>) =>
      executeMcpTool(
        "scuttle_delegate_task",
        { title: "Inspect", brief: "Check it", environmentId: bId, ...args },
        session,
        deps,
      ).then(
        () => "started",
        (error: Error) => error.message,
      ),
    [Symbol.asyncDispose]: async () => {
      await harness.stop();
      rmSync(root, { recursive: true, force: true });
    },
  };
};

it("says the linked machine has no project for this repo, and what to do next", async () => {
  await using t = await setup();
  const message = await t.delegate({ branch: "main" });

  expect(message).toContain("env_b has no project for this repo (github:acme/widgets)");
  expect(message).toContain("scratch: true");
  expect(message).toContain("clone the repo on env_b");
  expect(message).not.toContain("HTTP 400");
}, 15000);

it("passes on any other reason the linked machine gives", async () => {
  await using t = await setup();
  const message = await t.delegate({ scratch: true, headBranch: "feature" });

  expect(message).toContain("env_b rejected the request.");
  expect(message).toContain("headBranch needs the worktree runtime");
}, 15000);

it("names a branch the linked machine does not have", async () => {
  await using t = await setup();
  const cwd = await t.addRemoteProject();
  const message = await t.delegate({ cwd, branch: "mian" });

  expect(message).toContain("env_b rejected the request.");
  expect(message).toContain('Branch "mian" was not found locally');
}, 15000);

it("says this thread has no issue to link before contacting the machine", async () => {
  await using t = await setup();

  expect(await t.delegate({ issueId: "NOPE-1" })).toContain("Leave out issueId");
}, 15000);
