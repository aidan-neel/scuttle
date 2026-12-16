import { X as XIcon } from "@mynaui/icons-react";
import type { LensCaptureSession, LensSubmitPayload, LensTargetThread } from "@scuttle/contracts";
import { matchesKeyChord, toDesktopAccelerator } from "@scuttle/shared/speech";
import { useNavigate } from "@tanstack/react-router";
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { SavedDraft } from "@/components/home/composerDrafts.ts";
import { LensCanvas } from "@/components/lens/LensCanvas.tsx";
import { usePreferences } from "@/components/settings/preferences.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { NEW_THREAD_LOCATION } from "@/lib/workspaceTabRestore.ts";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { deliverHomeComposerDraft } from "./homeDraftBridge.ts";
import { lensErrorText, submitLensPayload, uploadLensAttachment } from "./lensSubmission.ts";

export type LensShortcutState =
  | { readonly kind: "unsupported" }
  | { readonly kind: "off" }
  | { readonly kind: "registered"; readonly accelerator: string }
  | { readonly kind: "failed"; readonly accelerator: string | null };

export interface LensContextValue {
  readonly shortcutState: LensShortcutState;
  readonly triggerWebCapture: () => Promise<void>;
}

const LensContext = createContext<LensContextValue>({
  shortcutState: { kind: "unsupported" },
  triggerWebCapture: async () => undefined,
});

export const useLens = (): LensContextValue => use(LensContext);

const stripDataPrefix = (value: string): string => {
  const comma = value.indexOf(",");
  return comma >= 0 ? value.slice(comma + 1) : value;
};

const captureDisplayFrame = async (): Promise<{
  readonly imageBase64: string;
  readonly width: number;
  readonly height: number;
}> => {
  if (typeof navigator === "undefined" || navigator.mediaDevices?.getDisplayMedia === undefined) {
    throw new Error("Screen capture is not available in this browser.");
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await new Promise<void>((resolve, reject) => {
      const onReady = () => {
        video.removeEventListener("error", onError);
        resolve();
      };
      const onError = () => {
        video.removeEventListener("loadeddata", onReady);
        reject(new Error("Could not read the captured screen."));
      };
      video.addEventListener("loadeddata", onReady, { once: true });
      video.addEventListener("error", onError, { once: true });
      void video.play().catch(() => undefined);
    });
    const width = Math.max(1, video.videoWidth);
    const height = Math.max(1, video.videoHeight);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("Canvas rendering is unavailable.");
    ctx.drawImage(video, 0, 0, width, height);
    return {
      imageBase64: stripDataPrefix(canvas.toDataURL("image/png")),
      width,
      height,
    };
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
};

const isPickerCancel = (error: unknown): boolean =>
  error instanceof DOMException &&
  (error.name === "NotAllowedError" || error.name === "AbortError");

export function LensProvider({ children }: { readonly children: ReactNode }) {
  const { lensEnabled, lensShortcutChord } = usePreferences();
  const activeThreadId = useWorkspaceSelector((state) => state.activeThreadId);
  const activeThreadTitle = useWorkspaceSelector((state) => {
    if (state.activeThreadId === null) return null;
    return (
      state.threadDetails[state.activeThreadId]?.thread.title ??
      state.threads.find((thread) => thread.id === state.activeThreadId)?.title ??
      null
    );
  });
  const { sendTurn } = useWorkspaceActions();
  const navigate = useNavigate();
  const [shortcutState, setShortcutState] = useState<LensShortcutState>({
    kind: "unsupported",
  });
  const [webSession, setWebSession] = useState<LensCaptureSession | null>(null);
  const [lensError, setLensError] = useState<string | null>(null);
  const capturingRef = useRef(false);
  const addToComposer = (draft: SavedDraft) =>
    deliverHomeComposerDraft(draft, () => void navigate(NEW_THREAD_LOCATION));
  const onDesktopLensSubmit = useEffectEvent((payload: LensSubmitPayload) => {
    void submitLensPayload(payload, {
      uploadAttachment: uploadLensAttachment,
      sendTurn,
      addToComposer,
    }).catch((error) => {
      setLensError(lensErrorText(error, "Could not send Lens capture."));
    });
  });

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (bridge === null) {
      setShortcutState(lensEnabled ? { kind: "unsupported" } : { kind: "off" });
      return;
    }
    if (bridge.setLensGlobalShortcut === undefined) {
      setShortcutState({ kind: "unsupported" });
      return;
    }
    const accelerator = toDesktopAccelerator(lensShortcutChord);
    let cancelled = false;
    void bridge
      .setLensGlobalShortcut({ enabled: lensEnabled && accelerator !== null, accelerator })
      .then((result) => {
        if (cancelled) return;
        if (!lensEnabled) {
          setShortcutState({ kind: "off" });
        } else if (result.registered) {
          setShortcutState({
            kind: "registered",
            accelerator: result.accelerator ?? accelerator ?? lensShortcutChord,
          });
        } else {
          setShortcutState({ kind: "failed", accelerator });
        }
      })
      .catch(() => {
        if (!cancelled) setShortcutState({ kind: "failed", accelerator });
      });
    return () => {
      cancelled = true;
    };
  }, [lensEnabled, lensShortcutChord]);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (bridge?.setLensTarget === undefined) return;
    const target: LensTargetThread = {
      threadId: activeThreadId,
      threadTitle: activeThreadTitle,
    };
    void bridge.setLensTarget(target).catch(() => undefined);
  }, [activeThreadId, activeThreadTitle]);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (bridge === null) return;
    const offSubmit = bridge.onLensSubmit?.((payload) => onDesktopLensSubmit(payload));
    const offError = bridge.onLensError?.((event) => {
      setLensError(event.message.trim().length > 0 ? event.message : "Lens capture failed.");
    });
    return () => {
      offSubmit?.();
      offError?.();
    };
  }, []);

  useEffect(() => {
    if (lensError === null) return;
    const timer = window.setTimeout(() => setLensError(null), 4000);
    return () => window.clearTimeout(timer);
  }, [lensError]);

  const triggerWebCapture = async () => {
    if (capturingRef.current || webSession !== null) return;
    capturingRef.current = true;
    try {
      const frame = await captureDisplayFrame();
      setWebSession({
        sessionId: `web-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        capturedAt: new Date().toISOString(),
        appName: "Browser",
        windowTitle: document.title.trim() || "Scuttle",
        pid: null,
        imageBase64: frame.imageBase64,
        imageWidth: frame.width,
        imageHeight: frame.height,
        windowBounds: null,
        monitorBounds: null,
        targetThreadId: activeThreadId,
        targetThreadTitle: activeThreadTitle,
      });
    } catch (error) {
      if (!isPickerCancel(error)) setLensError(lensErrorText(error, "Screen capture failed."));
    } finally {
      capturingRef.current = false;
    }
  };

  const onWebKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!lensEnabled || event.defaultPrevented || event.isComposing || event.repeat) return;
    if (event.target instanceof Element && event.target.closest("[data-shortcut-recorder]")) return;
    if (!matchesKeyChord(event, lensShortcutChord, IS_MAC)) return;
    event.preventDefault();
    event.stopPropagation();
    void triggerWebCapture();
  });

  useEffect(() => {
    if (getDesktopBridge() !== null) return;
    const listener = (event: KeyboardEvent) => onWebKeyDown(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  const handleWebSubmit = async (payload: LensSubmitPayload) => {
    await submitLensPayload(payload, {
      uploadAttachment: uploadLensAttachment,
      sendTurn,
      addToComposer,
      capturedAt: webSession?.capturedAt,
    });
    setWebSession(null);
  };

  return (
    <LensContext value={{ shortcutState, triggerWebCapture }}>
      {children}
      {typeof document !== "undefined" && webSession !== null
        ? createPortal(
            <LensCanvas
              key={webSession.sessionId}
              session={webSession}
              onCancel={() => setWebSession(null)}
              onSubmit={handleWebSubmit}
            />,
            document.body,
          )
        : null}
      {typeof document !== "undefined" && lensError !== null
        ? createPortal(
            <div
              role="alert"
              data-testid="lens-error"
              className="fixed bottom-5 left-1/2 z-[110] flex max-w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 items-center gap-2 rounded-card border border-danger/35 bg-[#1b1113]/96 px-3 py-2 text-label text-red-200 shadow-[0_18px_50px_-12px_rgba(0,0,0,0.8)] backdrop-blur"
            >
              <span className="min-w-0 flex-1">{lensError}</span>
              <button
                type="button"
                tabIndex={0}
                aria-label="Dismiss Lens error"
                className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-red-200/65 outline-none transition-colors hover:bg-white/10 hover:text-red-100 focus-visible:shadow-focus"
                onClick={() => setLensError(null)}
              >
                <Icon icon={XIcon} className="size-3" />
              </button>
            </div>,
            document.body,
          )
        : null}
    </LensContext>
  );
}
