import type { ProviderConfig, Thread } from "@scuttle/contracts";
import type { HarnessTurnInput } from "../providers/types.ts";
import type { TurnLaunchOptions } from "./turnRunner.ts";

export const buildHarnessTurnInput = (input: {
  readonly thread: Thread;
  readonly providerConfig: ProviderConfig;
  readonly prompt: string;
  readonly providerSessionId: string | undefined;
  readonly extraEnv: Readonly<Record<string, string>> | undefined;
  readonly launchOptions: TurnLaunchOptions | undefined;
}): Omit<HarnessTurnInput, "signal" | "emit"> => {
  const { thread, launchOptions: opts } = input;
  return {
    config: input.providerConfig,
    cwd: thread.cwd,
    prompt: input.prompt,
    ...(opts?.freshSessionPrompt ? { freshSessionPrompt: opts.freshSessionPrompt } : {}),
    ...(opts?.systemPromptAppend ? { systemPromptAppend: opts.systemPromptAppend } : {}),
    ...(opts?.freshSystemPromptAppend
      ? { freshSystemPromptAppend: opts.freshSystemPromptAppend }
      : {}),
    model: thread.modelSelection.model,
    ...(thread.modelSelection.effort ? { effort: thread.modelSelection.effort } : {}),
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    ...(input.providerSessionId ? { providerSessionId: input.providerSessionId } : {}),
    ...(opts?.attachments ? { attachments: opts.attachments } : {}),
    ...(opts?.resolvedAttachments ? { resolvedAttachments: opts.resolvedAttachments } : {}),
    ...(opts?.mcpServer ? { mcpServer: opts.mcpServer } : {}),
    ...(opts?.externalMcpServers ? { externalMcpServers: opts.externalMcpServers } : {}),
    ...(input.extraEnv ? { extraEnv: input.extraEnv } : {}),
  };
};
