import type { IssueMcpTokenInput, McpSessionRegistry } from "../mcp/McpSessionRegistry.ts";
import { listsQuestionTool } from "../mcp/sessionTools.ts";
import type { HarnessTurnInput } from "../providers/types.ts";
import type { TurnRunnerDeps } from "./turnRunner.ts";

const mcpRegistryByApiRef = new WeakMap<{ readonly url: string }, McpSessionRegistry>();
const mcpRegistryByRunner = new WeakMap<TurnRunnerDeps, McpSessionRegistry>();

export const registerMcpSessionRegistry = (
  apiBaseUrlRef: { readonly url: string },
  registry: McpSessionRegistry,
): void => {
  mcpRegistryByApiRef.set(apiBaseUrlRef, registry);
};

export const scuttleMcpServer = (
  registry: McpSessionRegistry | undefined,
  apiBaseUrl: string,
  claims: IssueMcpTokenInput,
): HarnessTurnInput["mcpServer"] => {
  if (!registry) return undefined;
  const issued = registry.issueToken(claims);
  return {
    url: `${apiBaseUrl.replace(/\/+$/, "")}/mcp`,
    authorizationHeader: issued.authorizationHeader,
    revoke: issued.revoke,
    threadId: claims.threadId,
    offersQuestionTool: listsQuestionTool(claims),
  };
};

/** The Scuttle MCP server a turn outside the runner uses, when the server registered one. */
export const scuttleMcpServerFor = (
  apiBaseUrlRef: { readonly url: string },
  claims: IssueMcpTokenInput,
): HarnessTurnInput["mcpServer"] =>
  scuttleMcpServer(mcpRegistryByApiRef.get(apiBaseUrlRef), apiBaseUrlRef.url, claims);

export const bindRunnerMcpRegistry = (
  apiBaseUrlRef: { readonly url: string },
  runnerDeps: TurnRunnerDeps,
): void => {
  const registry = mcpRegistryByApiRef.get(apiBaseUrlRef);
  if (registry) mcpRegistryByRunner.set(runnerDeps, registry);
};

export const runnerMcpRegistry = (runnerDeps: TurnRunnerDeps): McpSessionRegistry | undefined =>
  mcpRegistryByRunner.get(runnerDeps);
