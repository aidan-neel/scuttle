import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { ModelSelection, ProviderSnapshot } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { pickReviewSeats, readAuthorVendor } from "../../src/services/review/reviewSeats.ts";
import { accountLimits, accountSnapshot } from "../support/providerSnapshots.ts";
import {
  insertHistoryProject,
  insertHistoryThread,
  insertHistoryTurn,
} from "../support/threadHistoryFixtures.ts";

const claude = accountSnapshot("claude", "claude", { defaultModel: "claude-opus-5-6" });
const codex = accountSnapshot("codex-1", "codex", { defaultModel: "gpt-6.3-astra" });
const muse = accountSnapshot("muse", "muse");

const seat = (provider: ProviderSnapshot, model: string): ModelSelection => ({
  providerId: provider.id,
  providerKind: provider.kind,
  model,
});
type Input = Parameters<typeof pickReviewSeats>[0];
const pick = (rest: Partial<Input>) =>
  pickReviewSeats({
    pinned: null,
    pinnedVerifier: null,
    authorVendor: "anthropic",
    panel: [],
    mode: "flash",
    providers: [claude, codex],
    limits: [],
    ...rest,
  });
const reviewers = (rest: Partial<Input>) => pick(rest)?.reviewers.map((entry) => entry.providerId);

describe("pickReviewSeats", () => {
  it("keeps the author's vendor off its own review when another is connected", () => {
    expect(pick({})).toMatchObject({
      reviewers: [{ providerId: "codex-1" }],
      verifier: { providerId: "codex-1" },
      independence: "cross-vendor",
      pinned: false,
    });
    expect(reviewers({ authorVendor: "openai" })).toEqual([claude.id]);
  });

  it("verifies with a third vendor when there is one", () => {
    expect(pick({ providers: [claude, codex, muse] })?.verifier.providerId).toBe(muse.id);
  });

  it("skips panel seats that share the author's vendor", () => {
    const panel = [seat(claude, "claude-opus-5-6"), seat(codex, "gpt-6.3-astra")];
    expect(reviewers({ panel })).toEqual([codex.id]);
    expect(reviewers({ panel, authorVendor: null })).toEqual([claude.id, codex.id]);
  });

  it("falls back to the author's vendor when it is the only one, and says so", () => {
    expect(pick({ providers: [claude] })).toMatchObject({
      reviewers: [{ providerId: "claude" }],
      independence: "same-vendor",
    });
  });

  it("respects a reviewer the user chose", () => {
    expect(pick({ pinned: seat(claude, "claude-opus-5-6") })).toMatchObject({
      reviewers: [{ providerId: "claude" }],
      independence: "same-vendor",
      pinned: true,
    });
  });

  it("passes over an account with nothing left", () => {
    const limits = [accountLimits(codex, { session: 100, weekly: 60 })];
    expect(reviewers({ providers: [claude, codex, muse], limits })).toEqual([muse.id]);
  });
});

describe("readAuthorVendor", () => {
  it("reads the vendor that last worked in the reviewed checkout", () => {
    const db = new Database(":memory:");
    applyScuttleMigrations(db);
    insertHistoryProject(db, "project", "Demo");
    insertHistoryThread(db, {
      id: "thread",
      projectId: "project",
      title: "Work",
      branch: "feature",
      updatedAt: "2026-12-10T10:00:00.000Z",
    });
    insertHistoryTurn(db, {
      id: "turn",
      threadId: "thread",
      seq: 1,
      userMessage: "Go",
      assistantMessage: "Done",
      startedAt: "2026-12-10T10:00:00.000Z",
    });
    const read = (target: Parameters<typeof readAuthorVendor>[1]["target"], checkout = "/repo") =>
      readAuthorVendor(db, {
        projectId: ProjectId.make("project"),
        projectPath: "/repo",
        checkout,
        target,
      });
    const uncommitted = { kind: "uncommitted", stagedOnly: false } as const;
    expect(read(uncommitted)).toBe("anthropic");
    expect(read(uncommitted, "/repo-worktree")).toBeNull();
    expect(read({ kind: "branch", baseRef: "main", headRef: "feature" })).toBe("anthropic");
    expect(read({ kind: "branch", baseRef: "main", headRef: "other" })).toBeNull();
    db.close();
  });
});
