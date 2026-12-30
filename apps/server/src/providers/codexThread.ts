import { codexThreadPolicy } from "./codexApprovals.ts";
import { buildCodexMcpConfig } from "./codexHelpers.ts";
import { asString, errorMessage, isObject } from "./guards.ts";
import type { StdioJsonRpcProcess } from "./stdioJsonRpc.ts";
import type { HarnessTurnInput } from "./types.ts";

const HIDE_TIMEOUT_MS = 2_000;

/**
 * Archives the thread, which keeps it out of the Codex app and `codex resume` lists. Codex aborts a
 * turn whose thread is archived, so this waits until the turn is over.
 */
export const hideCodexThread = async (rpc: StdioJsonRpcProcess, threadId: string) => {
  await rpc.request("thread/archive", { threadId }, HIDE_TIMEOUT_MS).catch(() => null);
};

export const openCodexThread = async (
  rpc: StdioJsonRpcProcess,
  input: HarnessTurnInput,
  storedThreadId: string | undefined,
): Promise<{ readonly threadId: string; readonly prompt: string }> => {
  const sessionParams = {
    cwd: input.cwd,
    model: input.model,
    ...codexThreadPolicy(input.runtimeMode),
    ...buildCodexMcpConfig(input.mcpServer, input.externalMcpServers),
  };
  if (storedThreadId) {
    const resume = () =>
      rpc.request("thread/resume", { threadId: storedThreadId, ...sessionParams });
    // Codex refuses to resume an archived thread, which is how the last turn left it.
    const resumed = await resume()
      .catch((error: unknown) => {
        if (!/archived/i.test(errorMessage(error))) return null;
        return rpc.request("thread/unarchive", { threadId: storedThreadId }).then(resume);
      })
      .catch(() => null);
    if (isObject(resumed)) return { threadId: storedThreadId, prompt: input.prompt };
  }

  const started = await rpc.request("thread/start", sessionParams);
  const threadId =
    isObject(started) && isObject(started.thread) ? asString(started.thread.id) : undefined;
  if (!threadId) throw new Error("Codex app-server did not return a thread ID.");
  input.emit({ kind: "session", providerSessionId: threadId });
  const prompt = storedThreadId ? (input.freshSessionPrompt ?? input.prompt) : input.prompt;
  return { threadId, prompt };
};
