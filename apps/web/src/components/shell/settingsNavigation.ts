import { useRouter, useRouterState } from "@tanstack/react-router";
import { type RefObject, useEffect } from "react";
import {
  readSettingsReturn,
  rememberSettingsReturn,
  resolveSettingsReturn,
} from "@/lib/settingsReturn.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

export function useLeaveSettings(): () => void {
  const router = useRouter();
  const loading = useWorkspaceSelector((s) => s.loading);
  const error = useWorkspaceSelector((s) => s.error);
  const threads = useWorkspaceSelector((s) => s.threads);
  const agents = useWorkspaceSelector((s) => s.agents);
  return () => {
    router.history.push(
      resolveSettingsReturn(readSettingsReturn(), { loading, error, threads, agents }),
    );
  };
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
