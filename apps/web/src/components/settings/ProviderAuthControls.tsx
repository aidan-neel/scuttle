import type { ProviderSnapshot } from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { cn } from "@/lib/utils";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { useWorkspace } from "@/lib/workspace.tsx";
import { providerSummary, StatusDot } from "./primitives.tsx";
import { ProviderAuthDialog } from "./ProviderAuthDialog.tsx";
import { type AuthTone, authBadge, canSignInFromRow } from "./providerAuthModel.ts";
import {
  ProviderAuthContext,
  useProviderAuth,
  useProviderAuthInfo,
  useProviderAuthList,
} from "./useProviderAuth.ts";

const TONE_DOT: Record<AuthTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  neutral: "bg-fg-faint",
  pending: "bg-input",
};

export function AuthDot({
  tone,
  className,
}: {
  readonly tone: AuthTone;
  readonly className?: string;
}) {
  return <span aria-hidden className={cn("shrink-0 rounded-full", TONE_DOT[tone], className)} />;
}

export function ProviderAuthScope({ children }: { readonly children: ReactNode }) {
  const { providers } = useWorkspace();
  const { viewerIsHere } = useLocalMachine();
  const { authApi, isRemote, list, reload, recheck, sync, replace } = useProviderAuthList();
  const [target, setTarget] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const provider = providers.find((candidate) => candidate.id === target) ?? null;

  const openSignIn = (providerId: string) => {
    setTarget(providerId);
    setOpen(true);
  };

  const openChange = (next: boolean) => {
    setOpen(next);
    if (!next && target !== null) sync(target);
  };

  return (
    <ProviderAuthContext
      value={{ authApi, isRemote, list, reload, recheck, sync, replace, openSignIn }}
    >
      {children}
      <ProviderAuthDialog
        provider={provider}
        authApi={authApi}
        remote={isRemote || (provider?.kind === "antigravity" && !viewerIsHere)}
        open={open && provider !== null}
        onOpenChange={openChange}
        onStatusChange={() => {
          if (target !== null) sync(target);
        }}
      />
    </ProviderAuthContext>
  );
}

export function ProviderRowStatus({ provider }: { readonly provider: ProviderSnapshot }) {
  const info = useProviderAuthInfo(provider.id);
  const badge = info === null ? null : authBadge(info);
  const detail =
    provider.kind === "fx" &&
    (info?.status.kind === "not_installed" || info?.status.kind === "signed_out")
      ? provider.message
      : badge?.detail;

  return (
    <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-label text-fg-muted">
      {badge === null ? (
        <>
          <StatusDot status={provider.status} className="size-1.5" />
          <span className="truncate">{providerSummary(provider)}</span>
        </>
      ) : (
        <>
          <AuthDot tone={badge.tone} className="size-1.5" />
          <span className="shrink-0">{badge.label}</span>
          {detail && (
            <span className="truncate">
              <span aria-hidden>· </span>
              {detail}
            </span>
          )}
        </>
      )}
    </span>
  );
}

export function ProviderRowAction({ provider }: { readonly provider: ProviderSnapshot }) {
  const scope = useProviderAuth();
  const info = useProviderAuthInfo(provider.id);
  if (scope === null || info === null || !provider.enabled || !canSignInFromRow(info)) return null;

  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label={`Sign in to ${provider.name}`}
      tooltip={false}
      onClick={() => scope.openSignIn(provider.id)}
    >
      Sign in
    </Button>
  );
}
