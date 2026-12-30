import { MotionConfig } from "motion/react";
import { type ComponentProps, type ReactNode, useRef } from "react";
import { SkulletProvider } from "skullet/react";
import { useTheme } from "@/components/settings/preferences.ts";
import { useCloudAutoSync } from "@/components/settings/useCloudAutoSync.ts";
import { VoiceQuickSetup } from "@/components/speech/VoiceQuickSetup.tsx";
import { forgetResolvedQuestionDraft } from "@/components/thread/questionDrafts.ts";
import { TooltipProvider } from "@/components/ui/Tooltip.tsx";
import { LensProvider } from "@/lens/LensProvider.tsx";
import { usePlatformEvents } from "@/lib/platformEvents.ts";
import { useRenderMode } from "@/lib/renderMode.ts";
import { SelfDevRuntimeController } from "@/lib/selfDevRuntime.ts";
import { SKULLET_REVEAL } from "@/lib/skeletonLayout.ts";
import { WorkspaceProvider } from "@/lib/workspace.tsx";
import { VoiceProvider } from "@/speech/VoiceContext.tsx";
import { AgentRemovalToasts } from "./AgentRemovalToasts.tsx";
import { SettingsReturnBinding } from "./settingsNavigation.ts";
import { ShellLayout } from "./ShellLayout.tsx";
import { UpdateToast } from "./UpdateToast.tsx";
import { WindowsEnvironmentPrompt } from "./WindowsEnvironmentPrompt.tsx";
import { WorkspaceHeaderProvider } from "./WorkspaceHeaderContext.tsx";

export { agentComposerId, COMPOSER_ID } from "./composerIds.ts";

type SkulletTheme = NonNullable<ComponentProps<typeof SkulletProvider>["theme"]>;

let cachedSkulletTheme: { readonly software: boolean; readonly theme: SkulletTheme } | null = null;

const skulletTheme = (software: boolean): SkulletTheme => {
  if (cachedSkulletTheme?.software === software) return cachedSkulletTheme.theme;
  const theme: SkulletTheme = {
    dark: { base: "rgb(255 255 255 / 0.07)", highlight: "rgb(255 255 255 / 0.16)" },
    light: { base: "rgb(15 23 42 / 0.06)", highlight: "rgb(15 23 42 / 0.13)" },
    radius: "0.375rem",
    animation: software ? "none" : "shimmer",
    speed: "fast",
  };
  cachedSkulletTheme = { software, theme };
  return theme;
};

export function AppShell({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const software = useRenderMode() === "software";
  usePlatformEvents(forgetResolvedQuestionDraft);
  useCloudAutoSync();
  const leaveSettingsRef = useRef<(() => void) | null>(null);

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <SkulletProvider
          mode={theme.appearance}
          reveal={SKULLET_REVEAL}
          theme={skulletTheme(software)}
        >
          <WorkspaceProvider>
            <SelfDevRuntimeController />
            <LensProvider>
              <SettingsReturnBinding leaveRef={leaveSettingsRef} />
              <VoiceProvider>
                <WorkspaceHeaderProvider>
                  <ShellLayout leaveSettingsRef={leaveSettingsRef}>{children}</ShellLayout>
                </WorkspaceHeaderProvider>
                <VoiceQuickSetup />
                <WindowsEnvironmentPrompt />
                <div
                  role="status"
                  className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col items-end gap-2"
                >
                  <AgentRemovalToasts />
                  <UpdateToast />
                </div>
              </VoiceProvider>
            </LensProvider>
          </WorkspaceProvider>
        </SkulletProvider>
      </TooltipProvider>
    </MotionConfig>
  );
}
