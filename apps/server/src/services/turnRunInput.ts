import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type { ProviderConfig, Thread, ThreadAttachment } from "@scuttle/contracts";
import type { McpSessionRegistry } from "../mcp/McpSessionRegistry.ts";
import type { HarnessTurnInput, ResolvedAttachment } from "../providers/types.ts";
import { tryReadStoredAttachment } from "./AttachmentService.ts";
import type { TurnLaunchOptions } from "./turnRunner.ts";

export const buildHarnessTurnInput = (input: {
  readonly thread: Thread;
  readonly providerConfig: ProviderConfig;
  readonly prompt: string;
  readonly providerSessionId: string | undefined;
  readonly extraEnv: Readonly<Record<string, string>> | undefined;
  readonly launchOptions: TurnLaunchOptions | undefined;
}): Omit<HarnessTurnInput, "signal" | "emit"> => {
  const { thread, launchOptions } = input;
  return {
    config: input.providerConfig,
    cwd: thread.cwd,
    prompt: input.prompt,
    freshSessionPrompt: launchOptions?.freshSessionPrompt || undefined,
    systemPromptAppend: launchOptions?.systemPromptAppend,
    freshSystemPromptAppend: launchOptions?.freshSystemPromptAppend || undefined,
    model: thread.modelSelection.model,
    effort: thread.modelSelection.effort,
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    providerSessionId: input.providerSessionId,
    resolvedAttachments: launchOptions?.resolvedAttachments,
    mcpServer: launchOptions?.mcpServer,
    externalMcpServers: launchOptions?.externalMcpServers,
    extraEnv: input.extraEnv,
  };
};

interface ResolvedTurnAttachments {
  readonly persisted: ReadonlyArray<ThreadAttachment>;
  readonly images: ReadonlyArray<ResolvedAttachment>;
  readonly textOnly: ReadonlyArray<ThreadAttachment>;
}

export const resolveTurnAttachments = (
  db: Database,
  attachments: ReadonlyArray<ThreadAttachment>,
): ResolvedTurnAttachments => {
  const persisted: ThreadAttachment[] = [];
  const images: ResolvedAttachment[] = [];
  const textOnly: ThreadAttachment[] = [];
  for (const attachment of attachments) {
    const stored = attachment.id !== undefined ? tryReadStoredAttachment(db, attachment.id) : null;
    if (stored) {
      images.push(stored);
      persisted.push({
        id: stored.id,
        kind: "image",
        name: stored.name,
        mimeType: stored.mimeType,
        sizeBytes: stored.bytes.byteLength,
      });
      continue;
    }

    const kept: ThreadAttachment =
      attachment.id === undefined
        ? attachment
        : {
            name: attachment.name,
            ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
          };
    persisted.push(kept);
    textOnly.push(kept);
  }
  return { persisted, images, textOnly };
};

export const issueMcpServer = (input: {
  readonly registry: McpSessionRegistry;
  readonly apiBaseUrl: string;
  readonly thread: Thread;
  readonly providerConfig: ProviderConfig;
  readonly agentId: string | undefined;
  readonly delegationId: string | undefined;
}) => ({
  url: `${input.apiBaseUrl.replace(/\/+$/, "")}/mcp`,
  authorizationHeader: input.registry.issueToken({
    threadId: input.thread.id,
    projectId: input.thread.projectId,
    ...omitUndefined({
      agentId: input.agentId || undefined,
      delegationId: input.delegationId || undefined,
    }),
    providerId: input.providerConfig.id,
  }).authorizationHeader,
  threadId: input.thread.id,
});
