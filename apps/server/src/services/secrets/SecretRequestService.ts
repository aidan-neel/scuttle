import * as Crypto from "node:crypto";
import * as NodePath from "node:path";
import {
  type AnswerSecretRequestInput,
  type SecretDelivery,
  type SecretRequest,
  SecretRequestId,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../../config.ts";
import * as EventBus from "../EventBus.ts";
import { removeSecretFile, sweepSecretFiles, writeSecretFile } from "./secretFiles.ts";
import { SecretVaultService, type SecretVaultError } from "./SecretVaultService.ts";

const SECRET_REF_PREFIX = "secret-ref:";
const SECRET_REF_PATTERN = /^secret-ref:[0-9a-f]{32}$/;
export const DEFAULT_SECRET_REQUEST_TIMEOUT_MS = 10 * 60_000;
export const MAX_SECRET_REQUEST_TIMEOUT_MS = 60 * 60_000;
const DEFAULT_SECRET_TTL_MS = 60 * 60_000;

const SecretRequestErrorReason = Schema.Literals([
  "not-found",
  "already-answered",
  "invalid-ref",
  "ref-unavailable",
  "store-failed",
]);

export class SecretRequestError extends Schema.TaggedError<SecretRequestError>()(
  "SecretRequestError",
  { reason: SecretRequestErrorReason, detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }

  get httpStatus(): number {
    if (this.reason === "not-found") return 404;
    if (this.reason === "already-answered") return 409;
    return this.reason === "store-failed" ? 500 : 400;
  }
}

export type SecretRequestOutcome =
  | {
      readonly status: "saved";
      readonly delivery: "secretRef";
      readonly secretRef: string;
      readonly expiresAt: string;
    }
  | {
      readonly status: "saved";
      readonly delivery: "file";
      readonly file: string;
      readonly expiresAt: string;
    }
  | { readonly status: "declined" }
  | { readonly status: "expired" };

export interface OpenSecretRequestInput {
  readonly threadId: ThreadId;
  readonly projectId: string;
  readonly turnId?: string | undefined;
  readonly label: string;
  readonly reason: string;
  readonly suggestedKey?: string | undefined;
  readonly placeholder?: string | undefined;
  readonly url?: string | undefined;
  readonly delivery: SecretDelivery;
  readonly timeoutMs?: number | undefined;
}

export interface SecretRequestServiceOptions {
  readonly filesDir?: string;
  readonly secretTtlMs?: number;
  readonly sweepIntervalMs?: number;
  readonly now?: () => number;
}

export class SecretRequestService extends Context.Service<
  SecretRequestService,
  {
    readonly request: (
      input: OpenSecretRequestInput,
    ) => Effect.Effect<SecretRequestOutcome, SecretRequestError>;
    readonly answer: (
      threadId: ThreadId,
      requestId: SecretRequestId,
      input: AnswerSecretRequestInput,
    ) => Effect.Effect<SecretRequest, SecretRequestError | SecretVaultError>;
    readonly listPending: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<SecretRequest>>;
    readonly consume: (input: {
      readonly ref: string;
      readonly projectId: string;
    }) => Effect.Effect<string, SecretRequestError>;
  }
>()("scuttle/server/SecretRequestService") {}

interface PendingRequest {
  readonly view: SecretRequest;
  readonly projectId: string;
  readonly turnId: string | undefined;
  readonly settle: (outcome: SecretRequestOutcome) => void;
}

interface StoredSecret {
  readonly value: string;
  readonly projectId: string;
  readonly expiresAtMs: number;
}

const fail = (reason: SecretRequestError["reason"], detail: string) =>
  Effect.fail(new SecretRequestError({ reason, detail }));

const randomHex = () => Crypto.randomBytes(16).toString("hex");

export const isSecretRef = (value: unknown): value is string =>
  typeof value === "string" && SECRET_REF_PATTERN.test(value);

const make = (options: SecretRequestServiceOptions) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const eventBus = yield* EventBus.EventBus;
    const vault = yield* SecretVaultService;
    const filesDir = options.filesDir ?? NodePath.join(config.dataDir, "secret-files");
    const secretTtlMs = options.secretTtlMs ?? DEFAULT_SECRET_TTL_MS;
    const now = options.now ?? Date.now;
    const pending = new Map<string, PendingRequest>();
    const secrets = new Map<string, StoredSecret>();

    const publish = (request: SecretRequest) =>
      eventBus.publishSync({ kind: "secret.request.updated", request });

    const close = (id: string, outcome: SecretRequestOutcome) => {
      const entry = pending.get(id);
      if (!entry) return null;
      pending.delete(id);
      const status = outcome.status;
      const view: SecretRequest = { ...entry.view, status };
      publish(view);
      entry.settle(outcome);

      return view;
    };

    const unsubscribe = eventBus.subscribe((event) => {
      if (event.kind !== "turn.upserted" || event.turn.status === "running") return;
      for (const [id, entry] of pending) {
        if (entry.turnId === event.turn.id) close(id, { status: "expired" });
      }
    });

    const sweep = Effect.promise(async () => {
      const nowMs = now();
      for (const [ref, stored] of secrets) {
        if (stored.expiresAtMs <= nowMs) secrets.delete(ref);
      }
      await sweepSecretFiles(filesDir, (modifiedAtMs) => nowMs - modifiedAtMs > secretTtlMs);
    });

    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        unsubscribe();
        for (const id of pending.keys()) close(id, { status: "expired" });
        secrets.clear();
        await sweepSecretFiles(filesDir, () => true);
      }),
    );
    yield* sweep;
    yield* sweep.pipe(
      Effect.repeat(Schedule.spaced(Duration.millis(options.sweepIntervalMs ?? 10 * 60_000))),
      Effect.forkScoped,
    );

    const request = Effect.fn("SecretRequestService.request")(function* (
      input: OpenSecretRequestInput,
    ) {
      const timeoutMs = Math.min(
        MAX_SECRET_REQUEST_TIMEOUT_MS,
        Math.max(1_000, input.timeoutMs ?? DEFAULT_SECRET_REQUEST_TIMEOUT_MS),
      );
      const createdAtMs = now();
      const id = SecretRequestId.make(crypto.randomUUID());
      const view: SecretRequest = {
        id,
        threadId: input.threadId,
        label: input.label,
        reason: input.reason,
        ...(input.suggestedKey ? { suggestedKey: input.suggestedKey } : {}),
        ...(input.placeholder ? { placeholder: input.placeholder } : {}),
        ...(input.url ? { url: input.url } : {}),
        delivery: input.delivery,
        status: "pending",
        createdAt: new Date(createdAtMs).toISOString(),
        expiresAt: new Date(createdAtMs + timeoutMs).toISOString(),
      };

      return yield* Effect.callback<SecretRequestOutcome>((resume) => {
        const timer = setTimeout(() => close(id, { status: "expired" }), timeoutMs);
        const settle = (outcome: SecretRequestOutcome) => {
          clearTimeout(timer);
          resume(Effect.succeed(outcome));
        };
        pending.set(id, { view, projectId: input.projectId, turnId: input.turnId, settle });
        publish(view);

        return Effect.sync(() => {
          clearTimeout(timer);
          if (!pending.has(id)) return;
          pending.delete(id);
          publish({ ...view, status: "expired" });
        });
      });
    });

    const storeAnswer = (entry: PendingRequest, value: string) => {
      const expiresAtMs = now() + secretTtlMs;
      const expiresAt = new Date(expiresAtMs).toISOString();
      if (entry.view.delivery === "file") {
        return Effect.tryPromise({
          try: () => writeSecretFile(filesDir, randomHex(), value),
          catch: () =>
            new SecretRequestError({
              reason: "store-failed",
              detail:
                "Could not write the secret file. Check that Scuttle's data folder is writable.",
            }),
        }).pipe(
          Effect.map((file): SecretRequestOutcome => ({
            status: "saved",
            delivery: "file",
            file,
            expiresAt,
          })),
        );
      }

      const secretRef = `${SECRET_REF_PREFIX}${randomHex()}`;
      secrets.set(secretRef, { value, projectId: entry.projectId, expiresAtMs });
      return Effect.succeed<SecretRequestOutcome>({
        status: "saved",
        delivery: "secretRef",
        secretRef,
        expiresAt,
      });
    };

    const answering = new Set<SecretRequestId>();
    const answer = Effect.fn("SecretRequestService.answer")(function* (
      threadId: ThreadId,
      requestId: SecretRequestId,
      input: AnswerSecretRequestInput,
    ) {
      const entry = pending.get(requestId);
      if (!entry || entry.view.threadId !== threadId) {
        return yield* fail(
          "not-found",
          "This secret request is no longer open. The agent may have stopped waiting; ask it to request the value again.",
        );
      }
      if (answering.has(requestId)) {
        return yield* fail("already-answered", "Another answer is being processed.");
      }
      if (input.type === "decline") return close(requestId, { status: "declined" })!;

      answering.add(requestId);
      try {
        if (input.type === "secret" && input.saveToVault) {
          yield* vault.save({ ...input.saveToVault, secret: input.secret });
        }
        const value =
          input.type === "vault" ? yield* vault.resolveById(input.vaultSecretId) : input.secret;
        if (!pending.has(requestId)) return yield* fail("not-found", "The secret request expired.");

        const outcome = yield* storeAnswer(entry, value);
        const view = close(requestId, outcome);
        if (view) return view;

        if (outcome.status === "saved" && outcome.delivery === "secretRef") {
          secrets.delete(outcome.secretRef);
        }
        if (outcome.status === "saved" && outcome.delivery === "file") {
          yield* Effect.promise(() => removeSecretFile(outcome.file));
        }
        return yield* fail("already-answered", "This secret request was already answered.");
      } finally {
        answering.delete(requestId);
      }
    }, Effect.uninterruptible);

    const listPending = (threadId: ThreadId) =>
      Effect.sync(() =>
        [...pending.values()]
          .filter((entry) => entry.view.threadId === threadId)
          .map((entry) => entry.view),
      );

    const consume = Effect.fn("SecretRequestService.consume")(function* (input: {
      readonly ref: string;
      readonly projectId: string;
    }) {
      if (!isSecretRef(input.ref)) {
        return yield* fail(
          "invalid-ref",
          "Expected a secret reference like secret-ref:<32 hex>. Get one from scuttle_request_secret.",
        );
      }
      const stored = secrets.get(input.ref);
      if (stored && stored.expiresAtMs <= now()) secrets.delete(input.ref);
      if (!stored || stored.projectId !== input.projectId || stored.expiresAtMs <= now()) {
        return yield* fail(
          "ref-unavailable",
          "This secret reference was already used, expired, or belongs to another project. Request the secret again.",
        );
      }
      secrets.delete(input.ref);

      return stored.value;
    });

    return SecretRequestService.of({ request, answer, listPending, consume });
  });

export const layer = (options: SecretRequestServiceOptions = {}) =>
  Layer.effect(SecretRequestService, make(options));
