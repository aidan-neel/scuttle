import type { CreateReviewInput, Project, ReviewSettings } from "@scuttle/contracts";
import type { ProjectId, ReviewId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import { Lexer, type Token } from "marked";
import { SqliteDatabase } from "../../persistence/Sqlite.ts";
import { EventBus } from "../EventBus.ts";
import type { CommandRunner } from "../gitForge/processRunner.ts";
import { ProjectService } from "../ProjectService.ts";
import { readThreadById } from "../threadStore.ts";
import { ReviewService } from "./ReviewService.ts";
import { ReviewSettingsStore } from "./ReviewSettingsStore.ts";
import { makeSeenStore } from "./reviewStore.ts";
import { listPulls, pullComments } from "./reviewForge.ts";

const prose = (token: Token): string => {
  if (["code", "codespan", "blockquote", "html"].includes(token.type)) return " ";
  if (token.type === "list") return token.items.map(prose).join("\n");
  if ("tokens" in token && token.tokens) return token.tokens.map(prose).join("");
  return token.type === "text" ? token.text : " ";
};

export const mentionInstructions = (body: string, handle: string) => {
  if (/<!-- scuttle-(?:review|finding):/.test(body)) return null;
  const text = Lexer.lex(body).map(prose).join("\n");
  for (const match of text.matchAll(/(?<![\w@-])@[\w-]+/g)) {
    if (![handle.toLowerCase(), "@recoder"].includes(match[0].toLowerCase())) continue;
    return text
      .slice(match.index + match[0].length)
      .trim()
      .slice(0, 4000);
  }
  return null;
};

const eligible = (settings: ReviewSettings, id: ProjectId) =>
  settings.autoReviewEnabled && !settings.excludedProjectIds.includes(id);

const make = (runner: CommandRunner, enablePolling: boolean) =>
  Effect.gen(function* () {
    const { db } = yield* SqliteDatabase;
    const settingsStore = yield* ReviewSettingsStore;
    const reviews = yield* ReviewService;
    const projects = yield* ProjectService;
    const bus = yield* EventBus;
    const checks = Semaphore.makeUnsafe(1);
    const { seen, record } = makeSeenStore(db);
    const notifyTurnCompleted = Effect.fn("AutoReviewWatcher.notifyTurnCompleted")(function* (
      projectId: ProjectId,
      turnId?: string,
      worktree?: string,
    ) {
      const settings = yield* settingsStore.get();
      if (!eligible(settings, projectId) || !settings.triggers.onTurnComplete) return null;
      const key = `turn:${turnId ?? crypto.randomUUID()}`;
      if (seen(projectId, key)) return null;
      const result = yield* reviews.enqueue(
        {
          projectId,
          target: { kind: "uncommitted", stagedOnly: false },
          trigger: "auto_turn",
        },
        [key],
        worktree,
      );
      return result?.id ?? null;
    });

    const checkProject = Effect.fn("AutoReviewWatcher.checkProject")(function* (
      project: Project,
      settings: ReviewSettings,
      queued: ReviewId[],
    ) {
      const { id, path } = project;
      const { triggers } = settings;
      const pulls = yield* listPulls(runner, path);
      const baseline = !seen(id, "initialized");
      for (const { target, draft } of pulls) {
        const key = `${target.owner}/${target.repo}/${target.prNumber}`;
        const opened = `${key}:opened`;
        const head = `${key}:head:${target.headSha}`;
        const keys = [opened, head];
        const fresh = !seen(id, opened);
        let trigger: CreateReviewInput["trigger"] =
          fresh && triggers.onPrOpened
            ? "auto_pr_opened"
            : !fresh && triggers.onNewCommits && !seen(id, head)
              ? "auto_new_commits"
              : undefined;
        let instructions: string | undefined;
        if (triggers.onMention) {
          for (const comment of yield* pullComments(runner, path, target)) {
            const token = `${key}:comment:${comment.key}`;
            if (seen(id, token)) continue;
            keys.push(token);
            const request = mentionInstructions(comment.body, triggers.mentionHandle);
            if (request === null) continue;
            trigger = "auto_mention";
            instructions = request;
          }
        }
        if (
          !baseline &&
          trigger &&
          (!draft || !triggers.skipDrafts || trigger === "auto_mention")
        ) {
          const latest = yield* settingsStore.get();
          if (!eligible(latest, id)) return;
          const review = yield* reviews.enqueue(
            {
              projectId: id,
              target,
              trigger,
              ...(instructions ? { instructions } : {}),
            },
            keys,
          );
          if (review) queued.push(review.id);
        } else record(id, keys);
      }
      record(id, ["initialized"]);
    });

    const runAutoReviewCheck = Effect.fn("AutoReviewWatcher.runAutoReviewCheck")(function* () {
      return yield* checks.withPermit(
        Effect.gen(function* () {
          const settings = yield* settingsStore.get();
          const queuedReviews: ReviewId[] = [];
          let checkedProjects = 0;
          const { onPrOpened, onNewCommits, onMention } = settings.triggers;
          if (settings.autoReviewEnabled && (onPrOpened || onNewCommits || onMention)) {
            for (const project of yield* projects.list()) {
              if (
                !eligible(settings, project.id) ||
                !project.isGitRepo ||
                project.folderMissing ||
                project.environment
              )
                continue;
              yield* checkProject(project, settings, queuedReviews).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    checkedProjects++;
                  }),
                ),
                Effect.catch((error) =>
                  Effect.logDebug("Auto-review skipped project", project.id, error.message),
                ),
              );
            }
          }
          return { checkedProjects, queuedReviews, checkedAt: new Date().toISOString() };
        }),
      );
    });

    const turns = yield* Queue.unbounded<{
      projectId: ProjectId;
      turnId: string;
      worktree: string | undefined;
    }>();
    const wake = yield* Queue.dropping<void>(1);
    let settings = yield* settingsStore.get();
    const subscribe = () =>
      bus.subscribe((event) => {
        if (event.kind === "reviewSettings.updated") {
          settings = event.settings;
          Queue.offerUnsafe(wake, undefined);
        } else if (
          settings.autoReviewEnabled &&
          settings.triggers.onTurnComplete &&
          event.kind === "turn.upserted" &&
          event.turn.status === "completed"
        ) {
          const thread = readThreadById(db, event.turn.threadId);
          if (thread && !thread.environment)
            Queue.offerUnsafe(turns, {
              projectId: thread.projectId,
              turnId: event.turn.id,
              worktree: thread.worktreePath,
            });
        }
      });
    yield* Effect.acquireRelease(Effect.sync(subscribe), (unsubscribe) => Effect.sync(unsubscribe));
    yield* Effect.gen(function* () {
      const { projectId, turnId, worktree } = yield* Queue.take(turns);
      yield* notifyTurnCompleted(projectId, turnId, worktree).pipe(Effect.ignore);
    }).pipe(Effect.forever, Effect.forkScoped);
    if (enablePolling) {
      yield* Effect.gen(function* () {
        if (!settings.autoReviewEnabled) return yield* Queue.take(wake);
        yield* runAutoReviewCheck();
        yield* Queue.take(wake).pipe(Effect.timeoutOption(settings.pollIntervalMinutes * 60000));
      }).pipe(Effect.forever, Effect.forkScoped);
    }
    return { runAutoReviewCheck, notifyTurnCompleted };
  });

export class AutoReviewWatcher extends Context.Service<
  AutoReviewWatcher,
  Effect.Success<ReturnType<typeof make>>
>()("scuttle/server/AutoReviewWatcher") {}
export const layer = (runner: CommandRunner, enablePolling: boolean) =>
  Layer.effect(AutoReviewWatcher, make(runner, enablePolling));
