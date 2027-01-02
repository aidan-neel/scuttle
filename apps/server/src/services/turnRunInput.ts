import { resolve } from "node:path";
import { resolveEffectiveCrewContext } from "./drive/DriveService.ts";
import type { Database } from "bun:sqlite";
import {
  effectiveCompactAtTokens,
  keepValidPromptChips,
  type PromptChips,
  type ProviderConfig,
  type SendTurnInput,
  sessionWindowTokens,
  type TurnRouting,
  type Thread,
  type ThreadAttachment,
} from "@scuttle/contracts";
import { describeThreadOwner } from "../mcp/delegationRows.ts";
import type { HarnessTurnInput, ResolvedAttachment } from "../providers/types.ts";
import { findStoredAttachment, tryReadStoredAttachment } from "./AttachmentService.ts";
import { trackSessionProcess } from "./sessionProcesses.ts";
import { readTurnsForThread } from "./threadStore.ts";
import type { TurnLaunchOptions } from "./turnRunner.ts";
import { findSlotForCwd, slotEnv } from "./worktree/slotStore.ts";

const driveInstructions = (thread: Thread, dataDir: string | undefined) => {
  const captainThreadId = thread.captain ? thread.id : thread.captainThreadId;
  if (!dataDir || !captainThreadId) return "";
  const { paths, context } = resolveEffectiveCrewContext(resolve(dataDir, "drive"), {
    projectId: thread.projectId,
    captainThreadId,
    forCaptain: !!thread.captain,
  });
  return paths.length ? ["Scuttle Drive", ...paths, context, ""].join("\n") + "\n" : "";
};

export const buildHarnessTurnInput = (input: {
  readonly db: Database;
  readonly thread: Thread;
  readonly providerConfig: ProviderConfig;
  readonly prompt: string;
  readonly providerSessionId: string | undefined;
  readonly extraEnv: Readonly<Record<string, string>> | undefined;
  readonly dataDir: string | undefined;
  readonly launchOptions: TurnLaunchOptions | undefined;
}): Omit<HarnessTurnInput, "signal" | "emit"> => {
  const { db, thread, launchOptions } = input;
  const instructions = driveInstructions(thread, input.dataDir);
  const turns = readTurnsForThread(db, thread);
  const contextWindowTokens = sessionWindowTokens(
    thread.modelSelection.model,
    thread.lastUsage,
    turns,
  );
  const compactAtTokens = effectiveCompactAtTokens(thread.compactAtTokens, contextWindowTokens);
  const slot = findSlotForCwd(db, thread.cwd);
  return {
    config: input.providerConfig,
    cwd: thread.cwd,
    prompt: instructions + input.prompt,
    freshSessionPrompt: launchOptions?.freshSessionPrompt
      ? instructions + launchOptions.freshSessionPrompt
      : undefined,
    systemPromptAppend: launchOptions?.systemPromptAppend,
    model: thread.modelSelection.model,
    effort: thread.modelSelection.effort,
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    providerSessionId: input.providerSessionId,
    compactAtTokens,
    contextWindowTokens,
    threadRole: describeThreadOwner(db, thread.id).threadRole,
    resolvedAttachments: launchOptions?.resolvedAttachments,
    mcpServer: launchOptions?.mcpServer,
    externalMcpServers: launchOptions?.externalMcpServers,
    extraEnv: slot === null ? input.extraEnv : { ...slotEnv(slot), ...input.extraEnv },
    dataDir: input.dataDir,
    onProviderStarted: trackSessionProcess(db, thread.id),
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
    if (attachment.kind === "file" && attachment.id) {
      const file = findStoredAttachment(db, attachment.id);
      if (file?.attachment.kind === "file") {
        const { url: _url, ...metadata } = file.attachment;
        persisted.push(metadata);
        textOnly.push({ ...metadata, path: file.path });
        continue;
      }
    }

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

export type TurnMessageInput = { readonly routing?: TurnRouting } & Pick<
  SendTurnInput,
  "prompt" | "attachments" | "promptChips" | "modelSelection" | "runtimeMode" | "interactionMode"
>;

export const turnPromptChips = (
  prompt: string,
  attachments: ReadonlyArray<ThreadAttachment>,
  chips: PromptChips | undefined,
): { readonly promptChips?: PromptChips } => {
  const kept = keepValidPromptChips(prompt, attachments.length, chips ?? []);

  return kept.length > 0 ? { promptChips: kept } : {};
};
