import { orderedServers, orderedEntries } from "./mcpOrder.ts";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  ExternalMcpServer,
  ProviderConfig,
  ProviderKind,
  ProviderModel,
  ProviderSnapshot,
} from "@scuttle/contracts";
import serverPkg from "../../package.json";
import { MCP_STDIO_BRIDGE_COMMAND } from "../mcp/stdioBridge.ts";
import { isStandaloneBinaryDir } from "../standaloneBinary.ts";
import { buildClientCapabilitiesMeta } from "./acpQuirks.ts";
import { ANTIGRAVITY_STARTUP_MS, antigravityAcpAuthMethod } from "./antigravityPolicy.ts";
import { asString, errorMessage, isObject } from "./guards.ts";
import { safeErrorLine } from "./loginOutput.ts";
import { JsonRpcResponseError, type StdioJsonRpcProcess } from "./stdioJsonRpc.ts";
import type { HarnessTurnInput } from "./types.ts";

const STDIO_BRIDGE_CANDIDATES = [
  "../mcp/stdioBridge.ts",
  "stdioBridge.mjs",
  "../wsl-server/stdioBridge.mjs",
] as const;

// The desktop app ships this module inlined into wsl-server/server.mjs or bun/index.js,
// with the bridge bundled as wsl-server/stdioBridge.mjs.
export const resolveStdioBridgePath = (
  moduleDir: string,
  exists: (path: string) => boolean = NodeFS.existsSync,
): string => {
  const candidates = STDIO_BRIDGE_CANDIDATES.map((rel) => NodePath.resolve(moduleDir, rel));
  return candidates.find(exists) ?? candidates[0]!;
};

export const resolveStdioBridgeArgs = (
  moduleDir: string,
  exists: (path: string) => boolean = NodeFS.existsSync,
): ReadonlyArray<string> =>
  isStandaloneBinaryDir(moduleDir)
    ? [MCP_STDIO_BRIDGE_COMMAND]
    : [resolveStdioBridgePath(moduleDir, exists)];

export const DEFAULT_ACP_STDIO_BRIDGE_ARGS = resolveStdioBridgeArgs(import.meta.dir);

export const buildAcpMcpServers = (
  agentCapabilities: unknown,
  mcpServer: HarnessTurnInput["mcpServer"],
  externalMcpServers?: ReadonlyArray<ExternalMcpServer>,
  stdioBridgeArgs = DEFAULT_ACP_STDIO_BRIDGE_ARGS,
): ReadonlyArray<Record<string, unknown>> => {
  const mcpCaps =
    isObject(agentCapabilities) && isObject(agentCapabilities.mcpCapabilities)
      ? agentCapabilities.mcpCapabilities
      : undefined;
  const supportsHttp = mcpCaps?.http === true;
  const servers: Array<Record<string, unknown>> = [];

  if (mcpServer) {
    if (supportsHttp) {
      servers.push({
        type: "http",
        name: "scuttle",
        url: mcpServer.url,
        headers: [{ name: "Authorization", value: mcpServer.authorizationHeader }],
      });
    } else {
      servers.push({
        name: "scuttle",
        command: process.execPath,
        args: [...stdioBridgeArgs],
        env: [
          { name: "SCUTTLE_MCP_ENDPOINT", value: mcpServer.url },
          { name: "SCUTTLE_MCP_AUTHORIZATION", value: mcpServer.authorizationHeader },
        ],
      });
    }
  }

  for (const srv of orderedServers(externalMcpServers)) {
    if (!srv.enabled || srv.name.toLowerCase() === "scuttle") continue;
    if (srv.transport === "stdio" && srv.command) {
      servers.push({
        name: srv.name,
        command: srv.command,
        args: [...srv.args],
        env: orderedEntries(srv.env).map(([name, value]) => ({ name, value })),
      });
    } else if (srv.transport === "http" && srv.url) {
      if (supportsHttp) {
        servers.push({
          type: "http",
          name: srv.name,
          url: srv.url,
          headers: orderedEntries(srv.headers).map(([name, value]) => ({ name, value })),
        });
      } else {
        const env: Array<{ readonly name: string; readonly value: string }> = [
          { name: "SCUTTLE_MCP_ENDPOINT", value: srv.url },
        ];
        if (Object.keys(srv.headers).length > 0) {
          env.push({
            name: "SCUTTLE_MCP_HEADERS_JSON",
            value: JSON.stringify(Object.fromEntries(orderedEntries(srv.headers))),
          });
        }
        servers.push({
          name: srv.name,
          command: process.execPath,
          args: [...stdioBridgeArgs],
          env,
        });
      }
    }
  }
  return servers;
};

const CLIENT_VERSION =
  typeof serverPkg.version === "string" && serverPkg.version ? serverPkg.version : "0.1.0";

export const acpInitParams = (agentId: string, meta = buildClientCapabilitiesMeta(agentId)) => ({
  protocolVersion: 1,
  clientInfo: { name: "scuttle", title: "Scuttle", version: CLIENT_VERSION },
  clientCapabilities: Object.keys(meta).length > 0 ? { _meta: meta } : {},
});

export const authenticateAcpIfNeeded = async (
  rpc: StdioJsonRpcProcess,
  config: Pick<ProviderConfig, "kind" | "authMethod">,
): Promise<void> => {
  const methodId = antigravityAcpAuthMethod(config);
  if (!methodId) return;
  await rpc.request("authenticate", { methodId }, ANTIGRAVITY_STARTUP_MS);
};

// Without this, `permission_mode = "always-approve"` in the user's Grok config skips approvals.
const GROK_SESSION_META = { _meta: { yoloMode: false, autoMode: false } };

const sessionMeta = (kind: ProviderKind, append: string | undefined) => {
  if (kind === "cursor") return GROK_SESSION_META;
  const trimmed = append?.trim();
  if (kind !== "antigravity" || !trimmed) return {};
  return { _meta: { antigravity: { systemPrompt: { append: trimmed } } } };
};

export const openAcpSession = async (
  rpc: StdioJsonRpcProcess,
  input: HarnessTurnInput,
  mcpServers: ReadonlyArray<Record<string, unknown>>,
) => {
  let sessionId = input.providerSessionId;
  let turnPrompt = input.prompt;
  let sessionResult: unknown = null;
  if (sessionId) {
    const resumeParams = {
      sessionId,
      cwd: input.cwd,
      mcpServers,
      ...sessionMeta(input.config.kind, input.systemPromptAppend),
    };
    sessionResult = await rpc.request("session/resume", resumeParams, 20_000).catch(() =>
      // Grok replays the whole history on load, which would repeat it in the reply.
      input.config.kind === "cursor"
        ? null
        : rpc.request("session/load", resumeParams, 20_000).catch(() => null),
    );
    if (sessionResult === null) {
      sessionId = undefined;
      turnPrompt = input.freshSessionPrompt ?? input.prompt;
    }
  }
  if (!sessionId) {
    sessionResult = await rpc.request(
      "session/new",
      {
        cwd: input.cwd,
        mcpServers,
        ...sessionMeta(input.config.kind, input.systemPromptAppend),
      },
      30_000,
    );
    if (isObject(sessionResult)) sessionId = asString(sessionResult.sessionId);
    if (sessionId)
      input.emit({
        kind: "session",
        providerSessionId: sessionId,
        ...(input.providerSessionId ? { fresh: true } : {}),
      });
  }
  if (!sessionId) throw new Error("ACP did not return a session ID.");
  return { sessionId, sessionResult, turnPrompt };
};

// Agents that share the user's own session store would otherwise list one empty session per probe.
const deleteProbeSession = async (
  rpc: StdioJsonRpcProcess,
  initResult: unknown,
  sessionResult: unknown,
) => {
  const capabilities = isObject(initResult) ? initResult.agentCapabilities : undefined;
  const sessionCapabilities = isObject(capabilities) ? capabilities.sessionCapabilities : undefined;
  const sessionId = isObject(sessionResult) ? asString(sessionResult.sessionId) : undefined;
  if (!sessionId || !isObject(sessionCapabilities) || !isObject(sessionCapabilities.delete)) return;
  await rpc.request("session/delete", { sessionId }, 7_000).catch(() => null);
};

// ACP reserves -32000 for auth_required; older agents only say so in the message.
const ACP_AUTH_REQUIRED = -32000;
const AUTH_FAILURE_MESSAGE = /auth|sign\s*in|log\s*in|unauthenticated|api\s*key/i;

export const isAcpAuthRequired = (error: unknown) =>
  error instanceof JsonRpcResponseError && error.code === ACP_AUTH_REQUIRED;

const isAcpAuthFailure = (err: unknown) =>
  isAcpAuthRequired(err) || AUTH_FAILURE_MESSAGE.test(errorMessage(err));

export const antigravitySignInMessage = "Sign in to Antigravity in Settings → Providers.";

type AcpModelRefiner = (
  rpc: StdioJsonRpcProcess,
  sessionId: string,
  models: ReadonlyArray<ProviderModel>,
) => Promise<ReadonlyArray<ProviderModel>>;

export const runAcpSessionProbe = async (
  rpc: StdioJsonRpcProcess,
  agentId: string,
  spec: { readonly fallbackModels: ReadonlyArray<ProviderModel> },
  extractModels: (
    sr: unknown,
    fallback: ReadonlyArray<ProviderModel>,
  ) => ReadonlyArray<ProviderModel>,
  cwd: string,
  config?: Pick<ProviderConfig, "kind" | "authMethod">,
  refineModels?: AcpModelRefiner,
): Promise<Pick<ProviderSnapshot, "models" | "status" | "message">> => {
  let models: ReadonlyArray<ProviderModel> = spec.fallbackModels;
  const antigravity = agentId === "antigravity";
  let openingSession = false;
  try {
    const initResult = await rpc.request(
      "initialize",
      acpInitParams(agentId),
      antigravity ? ANTIGRAVITY_STARTUP_MS : 7_000,
    );
    // Google sign-in can open a browser from `authenticate`, which a background probe must not do.
    const probeMethod = config ? antigravityAcpAuthMethod(config) : undefined;
    if (config && probeMethod && probeMethod !== "oauth-personal") {
      await authenticateAcpIfNeeded(rpc, config);
    }
    openingSession = true;
    const sessionRes = await rpc.request(
      "session/new",
      { cwd, mcpServers: [] },
      antigravity ? 30_000 : 12_000,
    );
    openingSession = false;
    if (sessionRes !== null) models = extractModels(sessionRes, spec.fallbackModels);
    const probeSessionId = isObject(sessionRes) ? asString(sessionRes.sessionId) : undefined;
    if (antigravity && !probeSessionId)
      throw new Error("Antigravity did not return an ACP session ID.");
    if (refineModels && probeSessionId && models !== spec.fallbackModels)
      models = await refineModels(rpc, probeSessionId, models);
    await deleteProbeSession(rpc, initResult, sessionRes);
  } catch (error) {
    if (antigravity) {
      const auth = isAcpAuthRequired(error) || (openingSession && isAcpAuthFailure(error));
      const personal = (config?.authMethod ?? "oauth-personal") === "oauth-personal";
      return {
        models: [...models],
        status: auth ? "unauthenticated" : "unavailable",
        message: auth && personal ? antigravitySignInMessage : safeErrorLine(errorMessage(error)),
      };
    }
    if (openingSession && isAcpAuthFailure(error)) {
      return { models: [...models], status: "unauthenticated", message: errorMessage(error) };
    }
  } finally {
    rpc.kill();
  }
  return { models: [...models], status: "ready" };
};
