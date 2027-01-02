import { EffortLevel, type ProviderModel } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import * as Schema from "effect/Schema";
import { MUSE_EFFORTS } from "./catalog.ts";
import { JsonRpcResponseError, type StdioJsonRpcProcess } from "./stdioJsonRpc.ts";
import type { HarnessTurnInput } from "./types.ts";

const decodeInitialize = Schema.decodeUnknownSync(
  Schema.Struct({
    serverInfo: Schema.Struct({ version: Schema.String }),
    grantedCapabilities: Schema.Array(Schema.String),
  }),
);

export const initializeMuse = async (rpc: StdioJsonRpcProcess) => {
  const result = decodeInitialize(
    await rpc.request(
      "initialize",
      {
        clientInfo: { name: "scuttle", title: "Scuttle", version: "0.1.0" },
        capabilities: { requestedCapabilities: ["sessionMcp"], userInputDialogs: true },
      },
      10_000,
    ),
  );
  rpc.notify("initialized");

  return result;
};

const Model = Schema.Struct({
  modelId: Schema.NonEmptyString,
  displayLabel: Schema.String,
  isDefault: Schema.Boolean,
  defaultReasoningEffort: Schema.optionalKey(Schema.String),
  reasoningEffortVariants: Schema.optionalKey(Schema.Array(Schema.Struct({ tier: Schema.String }))),
  variants: Schema.optionalKey(Schema.Unknown),
});
export const decodeMuseCatalog = Schema.decodeUnknownSync(
  Schema.Struct({
    providerId: Schema.String,
    models: Schema.Array(Model),
  }),
);

const isEffort = Schema.is(EffortLevel);
const isVariants = Schema.is(Schema.Array(Schema.String));

const museName = ({ displayLabel, modelId }: typeof Model.Type) => {
  const label = displayLabel.trim();
  if (label && label !== modelId) return label;
  const match = /^muse-([a-z]+)-(\d+(?:\.\d+)*)$/.exec(modelId);
  if (!match) return modelId;
  const family = match[1]!;
  return `Muse ${family.charAt(0).toUpperCase()}${family.slice(1)} ${match[2]}`;
};

export const museModel = (model: typeof Model.Type): ProviderModel => {
  const described = model.reasoningEffortVariants?.map(({ tier }) => tier);
  const variants = isVariants(model.variants) ? model.variants : described;
  const efforts = variants?.filter(isEffort) ?? MUSE_EFFORTS.efforts;
  const preferred = model.defaultReasoningEffort ?? MUSE_EFFORTS.defaultEffort;
  const defaultEffort = isEffort(preferred) && efforts.includes(preferred) ? preferred : efforts[0];

  return {
    slug: model.modelId,
    name: museName(model),
    isDefault: model.isDefault,
    efforts,
    ...omitUndefined({ defaultEffort }),
  };
};

const museConfig = (input: HarnessTurnInput, capabilities: readonly string[]) => {
  const servers = new Map<string, unknown>();
  if (input.mcpServer) {
    servers.set("scuttle", {
      transport: "streamableHttp",
      url: input.mcpServer.url,
      headers: { Authorization: input.mcpServer.authorizationHeader },
    });
  }

  for (const server of input.externalMcpServers ?? []) {
    if (!server.enabled || server.name.toLowerCase() === "scuttle") continue;
    const { command, args, env, url, headers } = server;
    if (server.transport === "stdio" && command)
      servers.set(server.name, { transport: "stdio", command, args, env });
    if (server.transport === "http" && url)
      servers.set(server.name, { transport: "streamableHttp", url, headers });
  }

  if (servers.size && !capabilities.includes("sessionMcp")) {
    throw new Error("Muse did not grant sessionMcp. Update Muse Code to use Scuttle MCP servers.");
  }

  return omitUndefined({
    developerPrompt: input.systemPromptAppend,
    mcpServers: servers.size ? Object.fromEntries(servers) : undefined,
  });
};

const decodeSession = Schema.decodeUnknownSync(
  Schema.Struct({
    session: Schema.Struct({
      sessionId: Schema.NonEmptyString,
      approvalMode: Schema.optionalKey(Schema.Struct({ mode: Schema.String })),
    }),
  }),
);

const approvalModeFor = (input: HarnessTurnInput) => {
  if (input.interactionMode === "plan") return "promptUnmatched";
  if (input.runtimeMode === "full-access") return "allowAll";
  if (input.runtimeMode === "auto") return "onRequest";

  return "promptUnmatched";
};

export const openMuseSession = async (
  rpc: StdioJsonRpcProcess,
  input: HarnessTurnInput,
  capabilities: readonly string[],
) => {
  const config = museConfig(input, capabilities);
  const modelId = input.model;
  const approvalMode = approvalModeFor(input);
  const stored = input.providerSessionId;
  if (stored) {
    const resumed = await rpc
      .request("session/resume", {
        commandId: Bun.randomUUIDv7(),
        sessionId: stored,
        modelId,
        config,
        excludeItems: true,
      })
      .catch((error: unknown) => {
        if (error instanceof JsonRpcResponseError) return null;
        throw error;
      });

    if (resumed) {
      const { session } = decodeSession(resumed);
      const { sessionId } = session;
      if (session.approvalMode?.mode !== approvalMode) {
        await rpc.request("session/setApprovalMode", {
          commandId: Bun.randomUUIDv7(),
          sessionId,
          mode: approvalMode,
        });
      }

      return { sessionId, prompt: input.prompt };
    }
  }

  input.signal.throwIfAborted();
  const { session } = decodeSession(
    await rpc.request("session/start", {
      commandId: Bun.randomUUIDv7(),
      workspaceRoot: input.cwd,
      modelId,
      approvalMode,
      config,
    }),
  );
  const { sessionId } = session;
  input.emit({ kind: "session", providerSessionId: sessionId });
  const prompt = stored ? (input.freshSessionPrompt ?? input.prompt) : input.prompt;

  return { sessionId, prompt };
};
