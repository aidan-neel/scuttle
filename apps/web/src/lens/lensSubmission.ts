import { createScuttleApiClient } from "@scuttle/client-runtime";
import type { LensSubmitPayload, SendTurnInput, UploadedAttachment } from "@scuttle/contracts";
import { lensFileName } from "@scuttle/shared/lens";
import type { SavedDraft } from "@/components/home/composerDrafts.ts";
import { resolveDesktopServerUrl } from "@/lib/desktopBridge.ts";
import { base64PngToFile } from "./renderAnnotatedImage.ts";

export interface LensSubmissionDeps {
  readonly uploadAttachment: (file: File) => Promise<UploadedAttachment>;
  readonly sendTurn: (threadId: string, input: SendTurnInput) => Promise<unknown>;
  readonly addToComposer: (draft: SavedDraft) => void;
  readonly capturedAt?: string | undefined;
}

export const uploadLensAttachment = async (file: File): Promise<UploadedAttachment> => {
  const baseUrl = await resolveDesktopServerUrl();
  return createScuttleApiClient(baseUrl).uploadAttachment(file);
};

export const submitLensPayload = async (
  payload: LensSubmitPayload,
  deps: LensSubmissionDeps,
): Promise<UploadedAttachment> => {
  const fileName = lensFileName(payload.appName, deps.capturedAt ?? new Date().toISOString());
  const file = base64PngToFile(payload.imageBase64, fileName);
  const attachment = await deps.uploadAttachment(file);
  if (payload.targetThreadId !== null) {
    const input: SendTurnInput = {
      prompt: payload.prompt,
      attachments: [
        {
          id: attachment.id,
          kind: attachment.kind,
          name: attachment.name,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
        },
      ],
    };
    await deps.sendTurn(payload.targetThreadId, input);
    return attachment;
  }
  const draft: SavedDraft = {
    text: payload.prompt,
    images: [
      {
        id: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        at: payload.prompt.length,
      },
    ],
    embeds: [],
  };
  deps.addToComposer(draft);
  return attachment;
};

export const lensErrorText = (error: unknown, fallback: string): string => {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  if (typeof error === "string" && error.trim().length > 0) return error;
  return fallback;
};
