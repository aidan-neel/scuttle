import type { ExternalMcpServer, ProviderSnapshot, RuntimeMode } from "@scuttle/contracts";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import { runCliProbe } from "./adapterSupport.ts";
import { ALL_EFFORT_LEVELS } from "./catalog.ts";
import { toolPath } from "./shellPath.ts";

export const fxSignInMessage = "Sign in to fx.sh by running fx login in a terminal.";

export const fxPermissionMode = (mode: RuntimeMode) =>
  mode === "approval-required" || mode === "auto-accept-edits" ? "ask" : mode;

export const fxMcpServers = (
  servers: ReadonlyArray<ExternalMcpServer> | undefined,
  cwd: string,
  env: Record<string, string>,
) =>
  servers?.map((server) => {
    if (
      !server.enabled ||
      server.name.toLowerCase() === "scuttle" ||
      server.transport !== "stdio" ||
      !server.command ||
      NodePath.isAbsolute(server.command)
    )
      return server;
    const command = Bun.which(server.command, { cwd, PATH: toolPath({ ...env, ...server.env }) });
    if (!command)
      throw new Error(
        `fx.sh requires an absolute executable path for MCP server "${server.name}".`,
      );
    return { ...server, command };
  });

const decodeStatus = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      kind: Schema.Literal("status"),
      auth: Schema.NonEmptyString,
      auth_expired: Schema.optionalKey(Schema.Boolean),
      model: Schema.NonEmptyString,
      effort: Schema.optionalKey(Schema.String),
    }),
  ),
);

const decodeModels = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      kind: Schema.Literal("models"),
      ids: Schema.Array(Schema.NonEmptyString),
      models: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            id: Schema.NonEmptyString,
            name: Schema.optionalKey(Schema.NonEmptyString),
            efforts: Schema.optionalKey(Schema.Array(Schema.String)),
          }),
        ),
      ),
    }),
  ),
);

// session/new saves a conversation, so discovery uses the read-only CLI surfaces.
export const probeFx = async (
  binary: string,
  env: Record<string, string>,
): Promise<Pick<ProviderSnapshot, "status" | "models" | "message">> => {
  const status = await runCliProbe(binary, ["status", "--json"], env);
  const decoded = decodeStatus(status.stdout);
  if (!status.ok || decoded._tag === "None") {
    return {
      status: "unavailable",
      message: "Could not read fx.sh status. Check that `fx` is the fx.sh coding agent.",
      models: [],
    };
  }
  const active = decoded.value;
  if (active.auth === "missing" || active.auth_expired) {
    return { status: "unauthenticated", message: fxSignInMessage, models: [] };
  }

  const catalog = await runCliProbe(binary, ["models", "--json"], env, 15_000);
  const list = decodeModels(catalog.stdout);
  if (!catalog.ok || list._tag === "None" || !list.value.ids.length) {
    return {
      status: "unavailable",
      message: "No fx.sh models found. Check `fx models` in a terminal.",
      models: [],
    };
  }
  const details = new Map(list.value.models?.map((entry) => [entry.id, entry]));
  const models = Array.from(new Set(list.value.ids), (slug) => {
    const entry = details.get(slug);
    const efforts = ALL_EFFORT_LEVELS.filter((level) => entry?.efforts?.includes(level));
    const isDefault = slug === active.model;
    const defaultEffort = isDefault && efforts.find((level) => level === active.effort);
    return {
      slug,
      name: entry?.name ?? slug,
      isDefault,
      efforts,
      ...(defaultEffort ? { defaultEffort } : {}),
    };
  });
  return { status: "ready", models };
};
