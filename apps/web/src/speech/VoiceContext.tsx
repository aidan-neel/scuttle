import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { refreshMicrophones, selectedMicrophone, useMicrophoneInventory } from "./microphones.ts";
import { useDesktopVoiceShortcut, useVoiceShortcuts } from "./useVoiceShortcuts.ts";
import { createVoiceController, type VoiceController } from "./voiceController.ts";
import { appendDictationToDraft } from "./voiceDraft.ts";
import type { VoiceSnapshot } from "./voiceSnapshot.ts";
import { primeVoiceAudio } from "./voiceSounds.ts";

export const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

const VoiceControllerContext = createContext<VoiceController | null>(null);

const createAppVoiceController = () =>
  createVoiceController({
    hasFocus: () => document.hasFocus(),
    setHud: (state) => {
      void getDesktopBridge()
        ?.setVoiceHudState?.(state)
        .catch(() => undefined);
    },
    copyText: (text) =>
      navigator.clipboard === undefined
        ? Promise.reject(new Error("Clipboard is unavailable."))
        : navigator.clipboard.writeText(text),
    saveDraft: appendDictationToDraft,
    selectedMicrophone,
    refreshMicrophones,
  });

export function VoiceProvider({ children }: { readonly children: ReactNode }) {
  const [controller] = useState(createAppVoiceController);
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  useMicrophoneInventory();
  const skills = useWorkspaceSelector((state) => state.skills);
  const projectId = useWorkspaceSelector((state) => state.selectedProjectId);
  const projectName = useWorkspaceSelector(
    (state) =>
      state.projects.find((project) => project.id === state.selectedProjectId)?.name ?? null,
  );

  useEffect(() => {
    controller.setWorkspace({ skills, projectName });
  }, [controller, skills, projectName]);

  useEffect(() => {
    void controller.loadProject(projectId);
  }, [controller, projectId]);

  useEffect(() => {
    void controller.refresh().catch(() => undefined);
    const prime = () => primeVoiceAudio();
    window.addEventListener("pointerdown", prime, { once: true, capture: true });
    window.addEventListener("keydown", prime, { once: true, capture: true });
    return () => {
      window.removeEventListener("pointerdown", prime, { capture: true });
      window.removeEventListener("keydown", prime, { capture: true });
      controller.cancel();
    };
  }, [controller]);

  useVoiceShortcuts(controller, snapshot.settings, IS_MAC);
  useDesktopVoiceShortcut(controller, snapshot.settings, snapshot.status !== null);

  return <VoiceControllerContext value={controller}>{children}</VoiceControllerContext>;
}

export function useVoiceController(): VoiceController | null {
  return use(VoiceControllerContext);
}

export function useVoice(): {
  readonly controller: VoiceController;
  readonly snapshot: VoiceSnapshot;
} | null {
  const controller = use(VoiceControllerContext);
  const snapshot = useSyncExternalStore(
    controller?.subscribe ?? noopSubscribe,
    controller?.getSnapshot ?? nullSnapshot,
  );
  return controller === null || snapshot === null ? null : { controller, snapshot };
}

const noopSubscribe = () => () => undefined;
const nullSnapshot = () => null;
