import { afterAll, beforeAll, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import type { CreateIssueInput } from "@scuttle/contracts";
import type { AgentId } from "@scuttle/shared/ids";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as AttachmentService from "../../src/services/AttachmentService.ts";
import { type AppRuntime, type AppServices, createProjectAgent } from "./appRun.ts";
import { makeTempGitRepo } from "./gitRepo.ts";
import { PNG_BYTES } from "./imageBytes.ts";
import { removeDir } from "./removeDir.ts";

type ClaudeTurn = (input: HarnessTurnInput) => Promise<HarnessTurnResult>;

/** Answers every Claude turn in the file with `claudeTurn`. */
export const mockClaudeForFile = (claudeTurn: ClaudeTurn) => {
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  beforeAll(() => {
    spy = spyOn(claudeAdapter, "runTurn").mockImplementation(claudeTurn);
  });
  afterAll(() => spy.mockRestore());
};

/**
 * One app for every test in the file, rooted in a real temp dir that is removed after them.
 * The database is a file under the root unless `inMemoryDb` is set.
 */
export const useSharedApp = (
  prefix: string,
  options: { readonly inMemoryDb?: boolean; readonly claudeTurn?: ClaudeTurn } = {},
) => {
  let root = "";
  let runtime: AppRuntime;
  let repoCount = 0;

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix)));
    runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: options.inMemoryDb ? ":memory:" : NodePath.join(root, "state.sqlite"),
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
  });

  afterAll(async () => {
    await runtime.dispose();
    removeDir(root);
  });

  if (options.claudeTurn) mockClaudeForFile(options.claudeTurn);

  const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);

  return {
    root: () => root,
    run,
    /** A project named `<name><n>` on its own Git repo, with the agent it seeds. */
    newProjectAgent: (name: string) =>
      Effect.suspend(() => {
        const unique = `${name}${repoCount++}`;
        return createProjectAgent(makeTempGitRepo(root, unique), unique);
      }),
  };
};

type SharedApp = ReturnType<typeof useSharedApp>;

/** Image uploads and the issue calls that attach them, against a shared app. */
export const issueImageOps = ({ run, root }: SharedApp) => ({
  upload: (name = "shot.png") =>
    run(
      Effect.flatMap(AttachmentService.AttachmentService, (svc) =>
        svc.saveUpload({ name, mimeType: "image/png", bytes: PNG_BYTES }),
      ),
    ),
  discard: (id: string) =>
    run(Effect.flatMap(AttachmentService.AttachmentService, (svc) => svc.deleteUnused(id))),
  createIssue: (agentId: AgentId, input: typeof CreateIssueInput.Type) =>
    run(Effect.flatMap(AgentService.AgentService, (agents) => agents.createIssue(agentId, input))),
  listIssues: (agentId: AgentId) =>
    run(Effect.flatMap(AgentService.AgentService, (agents) => agents.listIssues(agentId))),
  imagePath: (id: string) => NodePath.join(root(), "attachments", `${id}.png`),
});

/** Answers every Claude turn in the file with "ok" and records its input. */
export const recordClaudeTurns = () => {
  const turns: HarnessTurnInput[] = [];
  mockClaudeForFile(async (input) => {
    turns.push(input);
    return { finalText: "ok", usage: { inputTokens: 1, outputTokens: 1 } };
  });
  return {
    turns,
    /** The turn at index `from`, once it starts. */
    nextTurn: async (from: number): Promise<HarnessTurnInput> => {
      for (let attempt = 0; attempt < 200; attempt++) {
        const turn = turns[from];
        if (turn) return turn;
        await Bun.sleep(10);
      }
      throw new Error("No agent turn started.");
    },
  };
};

/** "ok" when `promise` resolves, else the message it rejects with. */
export const outcome = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => "ok",
    (err: unknown) => (err instanceof Error ? err.message : String(err)),
  );
