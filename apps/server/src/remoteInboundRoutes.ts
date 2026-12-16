import { InboundDelegationInput, OrchestrateInput, RemoteCaller } from "@scuttle/contracts";
import { AgentDelegationId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  jsonError,
  makeResponders,
  matchRoute,
  readAndDecode,
  readOptionalAndDecode,
} from "./httpHelpers.ts";
import {
  cancelInboundDelegation,
  InboundError,
  listInboundDelegations,
  orchestrateRemoteTool,
  startInboundDelegation,
} from "./services/environment/remote/inboundDelegations.ts";

const caller = Schema.Struct({
  ...RemoteCaller.fields,
  depth: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
});
const Start = Schema.Struct({ ...InboundDelegationInput.fields, caller });
const Orchestrate = Schema.Struct({ ...OrchestrateInput.fields, caller });
const Filter = Schema.Struct({
  origin: Schema.optionalKey(Schema.String),
  requestId: Schema.optionalKey(Schema.String),
});
const Cancel = Schema.Struct({ reason: Schema.optionalKey(Schema.String) });

const { respond } = makeResponders((error) =>
  jsonError(error.message, error instanceof InboundError ? error.status : 400),
);
const inbound = "/api/threads/inbound-delegations";

export const handleRemoteInboundApiRequest = (request: Request, url: URL) =>
  Effect.gen(function* () {
    const { pathname } = url;
    if (request.method === "GET" && pathname === inbound) {
      return yield* respond(
        Schema.decodeUnknownEffect(Filter)(Object.fromEntries(url.searchParams)).pipe(
          Effect.flatMap(listInboundDelegations),
        ),
      );
    }
    if (request.method !== "POST") return null;

    if (pathname === "/api/threads/orchestrate") {
      return yield* respond(
        readAndDecode(request, Orchestrate).pipe(Effect.flatMap(orchestrateRemoteTool)),
      );
    }
    if (pathname === inbound) {
      return yield* respond(
        readAndDecode(request, Start).pipe(Effect.flatMap(startInboundDelegation)),
      );
    }

    const cancel = matchRoute(pathname, /^\/api\/threads\/inbound-delegations\/([^/]+)\/cancel$/);
    if (!cancel) return null;

    return yield* respond(
      Effect.gen(function* () {
        const id = yield* Schema.decodeUnknownEffect(AgentDelegationId)(cancel[0]);
        const { reason } = yield* readOptionalAndDecode(request, Cancel, {});
        return yield* cancelInboundDelegation(id, reason);
      }),
    );
  });
