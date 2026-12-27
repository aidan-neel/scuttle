import { ReviewSettings, type UpdateReviewSettingsInput } from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { SqliteDatabase } from "../../persistence/Sqlite.ts";
import { EventBus } from "../EventBus.ts";
import { reviewError } from "./reviewError.ts";

export const defaultReviewSettings = (): ReviewSettings => ({
  autoReviewEnabled: false,
  mode: "flash",
  budget: "medium",
  modelSelection: null,
  verifierModelSelection: null,
  triggers: {
    onPrOpened: false,
    onNewCommits: false,
    onMention: true,
    mentionHandle: "@scuttle",
    skipDrafts: true,
    onTurnComplete: false,
  },
  posting: { postResultsToPr: true, maxInlineComments: 25, checkThreshold: "high" },
  pollIntervalMinutes: 2,
  excludedProjectIds: [],
  ignoredPaths: [],
  reportLowSeverity: false,
  guidelines: "",
  updatedAt: new Date().toISOString(),
});

const make = Effect.gen(function* () {
  const { db } = yield* SqliteDatabase;
  const bus = yield* EventBus;
  db.run("INSERT OR IGNORE INTO review_settings VALUES (1, ?)", [
    JSON.stringify(defaultReviewSettings()),
  ]);
  const read = db.query<{ settings_json: string }, []>(
    "SELECT settings_json FROM review_settings WHERE id=1",
  );
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(ReviewSettings));
  const get = Effect.fn("ReviewSettingsStore.get")(function* () {
    return yield* Effect.sync(() => decode(read.get()?.settings_json));
  });
  const update = Effect.fn("ReviewSettingsStore.update")(function* (
    input: UpdateReviewSettingsInput,
  ) {
    const old = yield* get();
    const settings = {
      ...old,
      ...input,
      triggers: { ...old.triggers, ...input.triggers },
      posting: { ...old.posting, ...input.posting },
      updatedAt: new Date().toISOString(),
    };
    const { maxInlineComments } = settings.posting;
    if (!Number.isInteger(maxInlineComments) || maxInlineComments < 0 || maxInlineComments > 100)
      return yield* reviewError("Choose between 0 and 100 inline comments.");
    if (
      !Number.isInteger(settings.pollIntervalMinutes) ||
      settings.pollIntervalMinutes < 1 ||
      settings.pollIntervalMinutes > 1440
    )
      return yield* reviewError("Choose a polling interval between 1 and 1440 minutes.");
    if (!/^@[\w-]+$/.test(settings.triggers.mentionHandle))
      return yield* reviewError("Use a mention handle like @scuttle.");
    db.run("UPDATE review_settings SET settings_json=? WHERE id=1", [JSON.stringify(settings)]);
    bus.publishSync({ kind: "reviewSettings.updated", settings });
    return settings;
  });
  return { get, update };
});

export class ReviewSettingsStore extends Context.Service<
  ReviewSettingsStore,
  Effect.Success<typeof make>
>()("scuttle/server/ReviewSettingsStore") {}
export const layer = Layer.effect(ReviewSettingsStore, make);
