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
import { buildClientCapabilitiesMeta } from "./acpQuirks.ts";
import { explicitAcpAuthMethod } from "./antigravityPolicy.ts";
import type { StdioJsonRpcProcess } from "./stdioJsonRpc.ts";
import type { HarnessTurnInput } from "./types.ts";

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const asString = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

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

export const DEFAULT_ACP_STDIO_BRIDGE_PATH = resolveStdioBridgePath(import.meta.dir);

export const buildAcpMcpServers = (
  agentCapabilities: unknown,
  mcpServer: HarnessTurnInput["mcpServer"],
  externalMcpServers?: ReadonlyArray<ExternalMcpServer>,
  stdioBridgePath = DEFAULT_ACP_STDIO_BRIDGE_PATH,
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
        args: [stdioBridgePath],
        env: [
          { name: "SCUTTLE_MCP_ENDPOINT", value: mcpServer.url },
          { name: "SCUTTLE_MCP_AUTHORIZATION", value: mcpServer.authorizationHeader },
        ],
      });
    }
  }

  for (const srv of externalMcpServers ?? []) {
    if (!srv.enabled || srv.name.toLowerCase() === "scuttle") continue;
    if (srv.transport === "stdio" && srv.command) {
      servers.push({
        name: srv.name,
        command: srv.command,
        args: [...srv.args],
        env: Object.entries(srv.env).map(([name, value]) => ({ name, value })),
      });
    } else if (srv.transport === "http" && srv.url) {
      if (supportsHttp) {
        servers.push({
          type: "http",
          name: srv.name,
          url: srv.url,
          headers: Object.entries(srv.headers).map(([name, value]) => ({ name, value })),
        });
      } else {
        const env: Array<{ readonly name: string; readonly value: string }> = [
          { name: "SCUTTLE_MCP_ENDPOINT", value: srv.url },
        ];
        if (Object.keys(srv.headers).length > 0) {
          env.push({ name: "SCUTTLE_MCP_HEADERS_JSON", value: JSON.stringify(srv.headers) });
        }
        servers.push({
          name: srv.name,
          command: process.execPath,
          args: [stdioBridgePath],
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
  timeoutMs = 15_000,
): Promise<void> => {
  const methodId = explicitAcpAuthMethod(config);
  if (!methodId) return;
  await rpc.request("authenticate", { methodId }, timeoutMs);
};

const antigravitySessionMeta = (kind: ProviderKind, append: string | undefined) => {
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
  let fellBackToFresh = false;
  if (sessionId) {
    const p = {
      sessionId,
      cwd: input.cwd,
      mcpServers,
      ...antigravitySessionMeta(input.config.kind, input.systemPromptAppend),
    };
    sessionResult = await rpc
      .request("session/resume", p, 20_000)
      .catch(() => rpc.request("session/load", p, 20_000).catch(() => null));
    if (sessionResult === null) {
      sessionId = undefined;
      fellBackToFresh = true;
      turnPrompt = input.freshSessionPrompt ?? input.prompt;
    }
  }
  if (!sessionId) {
    const append = fellBackToFresh
      ? (input.freshSystemPromptAppend ?? input.systemPromptAppend)
      : input.systemPromptAppend;
    sessionResult = await rpc.request(
      "session/new",
      {
        cwd: input.cwd,
        mcpServers,
        ...antigravitySessionMeta(input.config.kind, append),
      },
      30_000,
    );
    if (isObject(sessionResult)) sessionId = asString(sessionResult.sessionId);
    if (sessionId) input.emit({ kind: "session", providerSessionId: sessionId });
  }
  if (!sessionId) throw new Error("ACP did not return a session ID.");
  return { sessionId, sessionResult, turnPrompt };
};

export const runAcpProbeCommand = async (
  cmd: string,
  args: ReadonlyArray<string>,
  env: Record<string, string>,
) => {
  const proc = Bun.spawn([cmd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env,
    windowsHide: true,
  });
  const timer = setTimeout(() => {
    try {
      proc.kill("SIGKILL");
    } catch {}
  }, 5_000);
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { ok: code === 0, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    return { ok: false, stdout: "", stderr: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
};

export const runAcpSessionProbe = async (
  rpc: StdioJsonRpcProcess,
  agentId: string,
  spec: { readonly name: string; readonly fallbackModels: ReadonlyArray<ProviderModel> },
  versionOk: boolean,
  extractModels: (
    sr: unknown,
    fallback: ReadonlyArray<ProviderModel>,
  ) => ReadonlyArray<ProviderModel>,
  cwd: string,
  config?: Pick<ProviderConfig, "kind" | "authMethod">,
) => {
  let models: ReadonlyArray<ProviderModel> = spec.fallbackModels;
  let status: ProviderSnapshot["status"] = "ready";
  let message: string | undefined;
  try {
    await rpc.request("initialize", acpInitParams(agentId), 7_000);
    if (config && explicitAcpAuthMethod(config)) {
      const authErr = await authenticateAcpIfNeeded(rpc, config, 7_000)
        .then(() => null)
        .catch((err: unknown) => (err instanceof Error ? err.message : String(err)));
      if (authErr !== null) {
        status = "unauthenticated";
        message = authErr;
        return { models: [...models], status, message };
      }
    }
    const sessionRes = await rpc
      .request("session/new", { cwd, mcpServers: [] }, 7_000)
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (/auth|sign\s*in|login|unauthenticated/i.test(msg)) {
          status = "unauthenticated";
          message = msg;
        }
        return null;
      });
    if (sessionRes !== null) models = extractModels(sessionRes, spec.fallbackModels);
  } catch (err) {
    if (!versionOk) {
      status = "unavailable";
      message = err instanceof Error ? err.message : `Failed to initialize ${spec.name} ACP.`;
    }
  } finally {
    rpc.kill();
  }
  return { models: [...models], status, ...(message ? { message } : {}) };
};
