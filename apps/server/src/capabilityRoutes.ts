import {
  BuiltInAgentModelRole,
  CAPABILITIES_PROTOCOL_VERSION,
  LEAD_HANDOFF_FEATURE,
  ProviderKind,
  REMOTE_AGENT_CREATE_FEATURE,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as MachineHeartbeat from "./cloud/MachineHeartbeat.ts";
import * as ServerConfig from "./config.ts";
import { jsonError } from "./httpHelpers.ts";
import { buildCapabilitiesProviders, listHiddenProviders } from "./mcp/capabilitiesView.ts";
import { describeRoleModelsFor } from "./mcp/delegationModels.ts";
import * as ModelTierService from "./services/ModelTierService.ts";
import * as ProviderService from "./services/ProviderService.ts";

const isProviderKind = Schema.is(ProviderKind);

const FEATURES = [
  "capabilities",
  "project-resolve",
  "orchestrate",
  "delegate",
  REMOTE_AGENT_CREATE_FEATURE,
  "handoff",
  LEAD_HANDOFF_FEATURE,
  "ws-subscribe",
];

export const handleCapabilityApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<
  Response | null,
  never,
  | MachineHeartbeat.MachineHeartbeat
  | ServerConfig.ServerConfig
  | ModelTierService.ModelTierService
  | ProviderService.ProviderService
> =>
  Effect.gen(function* () {
    if (request.method.toUpperCase() !== "GET" || url.pathname !== "/api/capabilities") {
      return null;
    }

    const rawCaller = url.searchParams.get("callerProviderKind");
    if (rawCaller !== null && !isProviderKind(rawCaller)) {
      return jsonError(
        `Invalid callerProviderKind "${rawCaller}". Allowed values: ${ProviderKind.literals.join(", ")}.`,
        400,
      );
    }

    const callerProviderKind = rawCaller ?? undefined;
    const providerId = url.searchParams.get("providerId")?.trim() || undefined;
    const modelQuery = url.searchParams.get("modelQuery")?.trim() || undefined;
    const includeParam = url.searchParams.get("includeUnavailable")?.trim().toLowerCase();
    const includeUnavailable = includeParam === "1" || includeParam === "true";
    const config = yield* ServerConfig.ServerConfig;
    const providersService = yield* ProviderService.ProviderService;
    const modelTierService = yield* ModelTierService.ModelTierService;
    const snapshots = yield* providersService.listSnapshots();
    const viewArgs = { providerId, modelQuery, includeUnavailable };
    const view = yield* Effect.try({
      try: () => ({
        providers: buildCapabilitiesProviders(snapshots, viewArgs, callerProviderKind),
        hidden: listHiddenProviders(snapshots, viewArgs, callerProviderKind),
      }),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    }).pipe(Effect.catch((error) => Effect.succeed(jsonError(error.message, 400))));
    if (view instanceof Response) return view;

    const heartbeat = yield* Effect.serviceOption(MachineHeartbeat.MachineHeartbeat);
    const environment = Option.isSome(heartbeat) ? yield* heartbeat.value.current() : null;
    const roleModels = describeRoleModelsFor(yield* modelTierService.getAll(), {});

    return Response.json({
      protocolVersion: CAPABILITIES_PROTOCOL_VERSION,
      serverVersion: config.version,
      environment,
      features: FEATURES,
      roles: [...BuiltInAgentModelRole.literals],
      roleModels,
      providers: view.providers,
      ...(view.hidden.length > 0 ? { unavailableProviders: view.hidden } : {}),
    });
  });
