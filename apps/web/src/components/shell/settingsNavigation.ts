import { useRouter, useRouterState } from "@tanstack/react-router";
import { type RefObject, useEffect } from "react";
import { escapeLeavesSettings } from "@/components/settings/settingsEscape.ts";
import { focusWhenMounted } from "@/lib/editorReturnFocus.ts";
import {
  readSettingsReturn,
  rememberSettingsReturn,
  resolveSettingsReturn,
} from "@/lib/settingsReturn.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { composerIdForHref } from "./composerIds.ts";

export function useLeaveSettings(): () => void {
  const router = useRouter();
  const loading = useWorkspaceSelector((s) => s.loading);
  const error = useWorkspaceSelector((s) => s.error);
  const threads = useWorkspaceSelector((s) => s.threads);
  const agents = useWorkspaceSelector((s) => s.agents);
  return () => {
    const target = resolveSettingsReturn(readSettingsReturn(), { loading, error, threads, agents });
    router.history.push(target);
    focusWhenMounted(composerIdForHref(target));
  };
}

export function useSettingsEscape(): void {
  const leave = useLeaveSettings();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!escapeLeavesSettings(event)) return;
      event.preventDefault();
      leave();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [leave]);
}

export function SettingsReturnBinding({
  leaveRef,
}: {
  readonly leaveRef: RefObject<(() => void) | null>;
}) {
  const href = useRouterState({ select: (state) => state.location.href });
  const leave = useLeaveSettings();

  useEffect(() => {
    rememberSettingsReturn(href);
  }, [href]);

  useEffect(() => {
    leaveRef.current = leave;
    return () => {
      leaveRef.current = null;
    };
  });

  return null;
}
