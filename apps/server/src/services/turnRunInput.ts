import { omitUndefined } from "@scuttle/shared/object";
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
    ...omitUndefined({
      freshSessionPrompt: opts?.freshSessionPrompt || undefined,
      systemPromptAppend: opts?.systemPromptAppend || undefined,
      freshSystemPromptAppend: opts?.freshSystemPromptAppend || undefined,
    }),
    model: thread.modelSelection.model,
    ...omitUndefined({ effort: thread.modelSelection.effort }),
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    ...omitUndefined({
      providerSessionId: input.providerSessionId || undefined,
      attachments: opts?.attachments,
      resolvedAttachments: opts?.resolvedAttachments,
      mcpServer: opts?.mcpServer,
      externalMcpServers: opts?.externalMcpServers,
      extraEnv: input.extraEnv,
    }),
  };
};
