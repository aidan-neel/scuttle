import {
  CreateScheduledTaskInput,
  ForwardedWebhook,
  UpdateScheduledTaskInput,
} from "@scuttle/contracts";
import { ProjectId, ScheduledTaskId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, matchRoute, notFoundByMessage, readAndDecode } from "./httpHelpers.ts";
import {
  WEBHOOK_MAX_BODY_BYTES,
  WEBHOOK_ROUTE_PREFIX,
  type WebhookDelivery,
} from "./services/schedule/webhook.ts";
import { WEBHOOK_SIGNATURE_HEADER } from "./services/schedule/webhookVerification.ts";
import * as ScheduledTaskService from "./services/ScheduledTaskService.ts";

const { respond, respondEmpty } = notFoundByMessage;

const deliveryResponse = (delivery: WebhookDelivery): Response => {
  switch (delivery.kind) {
    case "accepted":
      return Response.json(
        { runId: delivery.run.id, status: delivery.run.status },
        { status: 202 },
      );
    case "not-found":
      return jsonError("Webhook not found.", 404);
    case "unauthorized":
      return jsonError(
        `Webhook authentication failed. Send "Authorization: Bearer <secret>" or a "${WEBHOOK_SIGNATURE_HEADER}: sha256=<hex HMAC of the body>" header.`,
        401,
      );
    case "disabled":
      return jsonError("This scheduled task is disabled. Enable it to accept webhooks.", 409);
    case "unavailable":
      return jsonError(delivery.detail, 503);
    case "rate-limited":
      return jsonError("Too many webhook deliveries. Retry in a minute.", 429);
  }
};

const readCappedBody = (request: Request) =>
  Effect.tryPromise({
    try: async () => {
      const declared = Number(request.headers.get("content-length") ?? "0");
      if (!Number.isFinite(declared) || declared > WEBHOOK_MAX_BODY_BYTES) return null;
      const body = new Uint8Array(await request.arrayBuffer());
      return body.byteLength > WEBHOOK_MAX_BODY_BYTES ? null : body;
    },
    catch: () => new Error("Could not read the webhook body."),
  });

const handleWebhookDelivery = (request: Request, hookId: string) =>
  Effect.gen(function* () {
    if (request.method.toUpperCase() !== "POST") return jsonError("Use POST.", 405);
    const body = yield* readCappedBody(request).pipe(Effect.orElseSucceed(() => null));
    if (body === null) {
      return jsonError(`Webhook body must be at most ${WEBHOOK_MAX_BODY_BYTES} bytes.`, 413);
    }

    const service = yield* ScheduledTaskService.ScheduledTaskService;
    const delivery = yield* service.triggerWebhook({
      hookId,
      authorization: request.headers.get("authorization"),
      signature: request.headers.get(WEBHOOK_SIGNATURE_HEADER),
      contentType: request.headers.get("content-type"),
      body,
    });

    return deliveryResponse(delivery);
  });

const handleForwardedWebhook = (request: Request, taskId: ScheduledTaskId) =>
  Effect.gen(function* () {
    const webhook = yield* readAndDecode(request, ForwardedWebhook).pipe(Effect.result);
    if (webhook._tag === "Failure") return jsonError(webhook.failure.message, 400);
    const service = yield* ScheduledTaskService.ScheduledTaskService;
    const delivery = yield* service.acceptWebhook(taskId, webhook.success);

    return delivery.kind === "accepted" ? Response.json(delivery.run) : deliveryResponse(delivery);
  });

export const handleScheduleApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, ScheduledTaskService.ScheduledTaskService> =>
  Effect.gen(function* () {
    const pathname = url.pathname;
    const hook = matchRoute(pathname, new RegExp(`^${WEBHOOK_ROUTE_PREFIX}/([0-9a-f]{32})$`));
    if (hook !== null) return yield* handleWebhookDelivery(request, hook[0]!);
    if (pathname !== "/api/schedules" && !pathname.startsWith("/api/schedules/")) {
      return null;
    }

    const method = request.method.toUpperCase();
    const service = yield* ScheduledTaskService.ScheduledTaskService;

    if (method === "GET" && pathname === "/api/schedules") {
      const projectIdParam = url.searchParams.get("projectId");
      const projectId =
        projectIdParam && projectIdParam.trim().length > 0
          ? ProjectId.make(projectIdParam.trim())
          : undefined;
      return yield* respond(service.list(projectId));
    }

    if (method === "POST" && pathname === "/api/schedules") {
      return yield* respond(
        readAndDecode(request, CreateScheduledTaskInput).pipe(Effect.flatMap(service.create)),
        201,
      );
    }

    const scheduleRun = matchRoute(pathname, /^\/api\/schedules\/([^/]+)\/run$/);
    if (method === "POST" && scheduleRun !== null) {
      return yield* respond(service.runNow(ScheduledTaskId.make(scheduleRun[0]!)));
    }

    const webhook = matchRoute(pathname, /^\/api\/schedules\/([^/]+)\/webhook$/);
    if (method === "GET" && webhook !== null) {
      const taskId = ScheduledTaskId.make(webhook[0]!);
      return yield* respond(service.webhookCredentials(taskId, { rotate: false }));
    }

    const rotateWebhook = matchRoute(pathname, /^\/api\/schedules\/([^/]+)\/webhook\/rotate$/);
    if (method === "POST" && rotateWebhook !== null) {
      const taskId = ScheduledTaskId.make(rotateWebhook[0]!);
      return yield* respond(service.webhookCredentials(taskId, { rotate: true }));
    }

    const forwarded = matchRoute(pathname, /^\/api\/schedules\/([^/]+)\/webhook\/deliver$/);
    if (method === "POST" && forwarded !== null) {
      return yield* handleForwardedWebhook(request, ScheduledTaskId.make(forwarded[0]!));
    }

    const scheduleRuns = matchRoute(pathname, /^\/api\/schedules\/([^/]+)\/runs$/);
    if (method === "GET" && scheduleRuns !== null) {
      const limitParam = url.searchParams.get("limit");
      let limit: number | undefined;
      if (limitParam !== null && limitParam.trim().length > 0) {
        const parsed = Number(limitParam);
        if (!Number.isInteger(parsed) || parsed < 1) {
          return jsonError("Query parameter 'limit' must be a positive integer.", 400);
        }
        limit = parsed;
      }
      return yield* respond(service.listRuns(ScheduledTaskId.make(scheduleRuns[0]!), limit));
    }

    const scheduleById = matchRoute(pathname, /^\/api\/schedules\/([^/]+)$/);
    if (scheduleById !== null) {
      const taskId = ScheduledTaskId.make(scheduleById[0]!);
      if (method === "GET") {
        return yield* respond(service.get(taskId));
      }
      if (method === "PATCH") {
        return yield* respond(
          readAndDecode(request, UpdateScheduledTaskInput).pipe(
            Effect.flatMap((input) => service.update(taskId, input)),
          ),
        );
      }
      if (method === "DELETE") {
        return yield* respondEmpty(service.remove(taskId));
      }
    }

    return null;
  });
