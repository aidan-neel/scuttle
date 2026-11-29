import { createScuttleSpeechApi, type ScuttleSpeechApi } from "@scuttle/client-runtime";
import { resolveAttachmentBaseUrl } from "@/components/home/composerEmbeds.ts";

let pending: Promise<ScuttleSpeechApi> | null = null;

export const getSpeechBaseUrl = (): Promise<string | undefined> => resolveAttachmentBaseUrl();

export const getSpeechApi = (): Promise<ScuttleSpeechApi> => {
  pending ??= getSpeechBaseUrl().then((baseUrl) => createScuttleSpeechApi(baseUrl));
  return pending;
};
