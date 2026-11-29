import { describeApiError, type ScuttleSpeechApi } from "@scuttle/client-runtime";
import type { SpeechModelInfo, SpeechModelsResponse } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getSpeechApi } from "./speechClient.ts";
import type { VoiceController } from "./voiceController.ts";

const POLL_MS = 1_000;

export type SpeechModelsState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly models: ReadonlyArray<SpeechModelInfo> };

export const isBusyModel = (model: SpeechModelInfo): boolean =>
  model.state === "downloading" || model.state === "verifying";

export function useSpeechModels(controller: VoiceController | null) {
  const [state, setState] = useState<SpeechModelsState>({ kind: "loading" });
  const [actionError, setActionError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const models = state.kind === "ready" ? state.models : [];
  const busy = models.some(isBusyModel);

  const syncStatus = async (api: ScuttleSpeechApi) => {
    if (controller !== null) controller.setStatus(await api.getStatus());
  };

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      getSpeechApi()
        .then((api) => api.listModels({ benchmarks: true }))
        .then(
          (response) => {
            if (!cancelled) setState({ kind: "ready", models: response.models });
          },
          (error: unknown) => {
            if (!cancelled) {
              setState({
                kind: "error",
                message: describeApiError(error, "Could not load models."),
              });
            }
          },
        );
    void load();
    const timer = busy ? setInterval(() => void load(), POLL_MS) : null;
    return () => {
      cancelled = true;
      if (timer !== null) clearInterval(timer);
    };
  }, [busy, revision]);

  const run = async (
    action: (api: ScuttleSpeechApi) => Promise<SpeechModelsResponse>,
    fallback: string,
  ): Promise<boolean> => {
    setActionError(null);
    try {
      const api = await getSpeechApi();
      const response = await action(api);
      setState({ kind: "ready", models: response.models });
      await syncStatus(api);
      return true;
    } catch (error) {
      setActionError(describeApiError(error, fallback));
      setRevision((value) => value + 1);
      return false;
    }
  };

  return {
    state,
    models,
    actionError,
    clearActionError: () => setActionError(null),
    reload: () => setRevision((value) => value + 1),
    download: (modelId: string) => {
      setState((current) =>
        current.kind === "ready"
          ? {
              kind: "ready",
              models: current.models.map((model) =>
                model.id === modelId ? { ...model, state: "downloading", downloaded: 0 } : model,
              ),
            }
          : current,
      );
      return run((api) => api.downloadModel(modelId), "Download failed.");
    },
    cancel: (modelId: string) => run((api) => api.cancelDownload(modelId), "Could not cancel."),
    select: (modelId: string) => run((api) => api.selectModel(modelId), "Could not use model."),
    remove: (modelId: string) => run((api) => api.removeModel(modelId), "Could not remove model."),
    link: (path: string) => run((api) => api.linkModel(path), "Could not link that path."),
  };
}

export function preferredLanguages(): ReadonlyArray<string> {
  if (typeof navigator === "undefined") return [];
  const tags = navigator.languages.length > 0 ? navigator.languages : [navigator.language];
  return [...new Set(tags.map((tag) => tag.split("-")[0]!.toLowerCase()).filter(Boolean))];
}
