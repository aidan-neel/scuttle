import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { EnvironmentId } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import {
  CheckoutFileError,
  CheckoutFileService,
  layer,
  MAX_CHECKOUT_FILE_BYTES,
  readCheckoutFileAt,
} from "../../src/services/CheckoutFileService.ts";
import { insertThreadRow } from "../../src/services/threadStore.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { CAN_LINK_FILES } from "../support/platform.ts";

const NOW = "2026-12-08T00:00:00.000Z";

const failureOf = (run: () => unknown): CheckoutFileError => {
  try {
    run();
  } catch (error) {
    if (error instanceof CheckoutFileError) return error;
    throw error;
  }
  throw new Error("Expected the read to fail.");
};

describe("CheckoutFileService", () => {
  const temp = useTempDirs();

  const checkout = () => {
    const root = temp.make("scuttle-checkout-file-");
    const repo = NodePath.join(root, "repo");
    NodeFS.mkdirSync(NodePath.join(repo, "apps/web"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(repo, "README.md"), "# Demo\n");
    NodeFS.writeFileSync(NodePath.join(repo, "apps/web/App.tsx"), "export const App = 1;\n");
    NodeFS.writeFileSync(NodePath.join(root, "outside.txt"), "secret\n");
    return { root, repo };
  };

  it("reads a checkout-relative text file", () => {
    const { repo } = checkout();

    expect(readCheckoutFileAt(repo, "apps/web/App.tsx")).toEqual({
      path: "apps/web/App.tsx",
      content: "export const App = 1;\n",
      sizeBytes: 22,
      truncated: false,
    });
  });

  it.each([
    "../outside.txt",
    "apps/../../outside.txt",
    "/etc/hosts",
    "",
    "a//b.ts",
    "a\\b.ts",
    ".git/config",
  ])("refuses %p as outside the checkout", (path) => {
    const { repo } = checkout();

    expect(failureOf(() => readCheckoutFileAt(repo, path)).reason).toBe("invalid");
  });

  it.skipIf(!CAN_LINK_FILES)("refuses a symlink that points outside the checkout", () => {
    const { root, repo } = checkout();
    NodeFS.symlinkSync(NodePath.join(root, "outside.txt"), NodePath.join(repo, "leak.md"));

    const error = failureOf(() => readCheckoutFileAt(repo, "leak.md"));
    expect(error.reason).toBe("invalid");
    expect(error.message).toContain("points outside the checkout");
  });

  it.each([".env", ".env.local", "apps/web/.ENV", ".aws/credentials", "apps/.ssh/id_ed25519"])(
    "refuses %p because it may hold secrets",
    (path) => {
      const { repo } = checkout();
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(repo, path)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(repo, path), "TOKEN=1\n");

      const error = failureOf(() => readCheckoutFileAt(repo, path));
      expect(error.reason).toBe("invalid");
      expect(error.message).toContain("may hold secrets");
    },
  );

  it.each([".env.example", ".env.sample"])("reads the %p template", (path) => {
    const { repo } = checkout();
    NodeFS.writeFileSync(NodePath.join(repo, path), "TOKEN=\n");

    expect(readCheckoutFileAt(repo, path).content).toBe("TOKEN=\n");
  });

  it.skipIf(!CAN_LINK_FILES).each([
    { target: ".env", message: "may hold secrets" },
    { target: ".git/config", message: "Git data" },
  ])("refuses a symlink inside the checkout that points at $target", ({ target, message }) => {
    const { repo } = checkout();
    NodeFS.mkdirSync(NodePath.join(repo, ".git"));
    NodeFS.writeFileSync(NodePath.join(repo, target), "token\n");
    NodeFS.symlinkSync(NodePath.join(repo, target), NodePath.join(repo, "notes.md"));

    const error = failureOf(() => readCheckoutFileAt(repo, "notes.md"));
    expect(error.reason).toBe("invalid");
    expect(error.message).toContain(message);
  });

  it("reports a missing file as not found with the path", () => {
    const { repo } = checkout();

    const error = failureOf(() => readCheckoutFileAt(repo, "docs/missing.md"));
    expect(error.reason).toBe("not-found");
    expect(error.httpStatus).toBe(404);
    expect(error.message).toContain('"docs/missing.md"');
  });

  it("refuses binary files and directories", () => {
    const { repo } = checkout();
    NodeFS.writeFileSync(NodePath.join(repo, "logo.svg"), new Uint8Array([60, 0, 1, 2]));

    expect(failureOf(() => readCheckoutFileAt(repo, "logo.svg")).reason).toBe("binary");
    expect(failureOf(() => readCheckoutFileAt(repo, "apps/web")).reason).toBe("invalid");
  });

  it("returns the first 512 KB of a larger file and marks it truncated", () => {
    const { repo } = checkout();
    NodeFS.writeFileSync(NodePath.join(repo, "big.txt"), "x".repeat(MAX_CHECKOUT_FILE_BYTES + 10));

    const file = readCheckoutFileAt(repo, "big.txt");
    expect(file.content.length).toBe(MAX_CHECKOUT_FILE_BYTES);
    expect(file.sizeBytes).toBe(MAX_CHECKOUT_FILE_BYTES + 10);
    expect(file.truncated).toBe(true);
  });

  const runRead = (cwd: string, threadId: string, path: string, remote = false) => {
    const db = new Database(":memory:");
    applyScuttleMigrations(db);
    const projectId = ProjectId.make("proj-1");
    db.prepare(
      "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES (?, 'demo', ?, 1, 'main', ?, ?)",
    ).run(projectId, cwd, NOW, NOW);
    insertThreadRow(db, {
      id: ThreadId.make("thread-1"),
      projectId,
      projectName: "demo",
      title: "Demo",
      runtime: "local",
      branch: "main",
      cwd,
      modelSelection: {
        providerId: ProviderId.make("claude"),
        providerKind: "claude",
        model: "any-model",
      },
      runtimeMode: "auto",
      interactionMode: "default",
      status: { kind: "idle" },
      ...(remote ? { environment: { id: EnvironmentId.make("env-1"), name: "Mac mini" } } : {}),
      now: NOW,
    });
    const sqlite = Layer.succeed(
      Sqlite.SqliteDatabase,
      Sqlite.SqliteDatabase.of({ db, ping: () => Effect.succeed(true) }),
    );
    return Effect.runPromise(
      Effect.gen(function* () {
        const files = yield* CheckoutFileService;
        return yield* files.read(ThreadId.make(threadId), path);
      }).pipe(Effect.flip, Effect.provide(layer.pipe(Layer.provide(sqlite)))),
    ).finally(() => db.close());
  };

  it("reads from the thread's own checkout and names an unknown thread", async () => {
    const { repo } = checkout();

    const missing = await runRead(repo, "thread-404", "README.md");
    expect(missing.reason).toBe("not-found");
    expect(missing.message).toContain("thread-404");
  });

  it("refuses a thread whose files live in a linked environment", async () => {
    const { repo } = checkout();

    const remote = await runRead(repo, "thread-1", "README.md", true);
    expect(remote.reason).toBe("remote");
    expect(remote.message).toContain("Mac mini");
  });
});
