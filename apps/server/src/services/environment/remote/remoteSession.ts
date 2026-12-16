import type { McpSessionContext } from "../../../mcp/McpSessionRegistry.ts";

export const remoteSession = (threadId: string, projectId: string): McpSessionContext => {
  const now = Date.now();

  // Provider IDs are machine-local. Only the inbound parent's recorded kind identifies the caller.
  return { threadId, projectId, providerId: undefined, createdAt: now, lastSeenAt: now };
};
