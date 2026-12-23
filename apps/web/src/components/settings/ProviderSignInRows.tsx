import {
  ChevronRight as ChevronRightIcon,
  Key as KeyIcon,
  Refresh as RefreshIcon,
  Terminal as TerminalIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { ProviderApiKeySpec, ProviderAuthInfo, ProviderSnapshot } from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { CopyCodeButton } from "@/components/account/CopyCodeButton.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DialogAlert } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MorphHeight } from "@/components/ui/MorphHeight.tsx";
import { cn } from "@/lib/utils";
import { AuthDot } from "./ProviderAuthControls.tsx";
import { ProviderApiKeyForm } from "./ProviderApiKeyForm.tsx";
import { ProviderErrorDetail } from "./ProviderErrorDetail.tsx";
import {
  type AuthPanel,
  type AuthTone,
  apiKeyHelp,
  authPanel,
  formatSavedAt,
} from "./providerAuthModel.ts";
import { SettingsRow } from "./primitives.tsx";
import { type ProviderAuthScopeValue, useProviderAuth } from "./useProviderAuth.ts";

type Confirm = "sign_out" | "remove_key";

// Cancels the md ghost buttons' inline padding so their text lines up with the row text when wrapped.
const GHOST_ACTIONS = "-mx-[0.5625rem] flex items-center gap-1";

const SIGNED_OUT_HINT: Record<"cli" | "terminal" | "none", (name: string) => string> = {
  cli: (name) => `Sign in with your ${name} account in the browser.`,
  terminal: () => "Run this in a terminal, then re-check.",
  none: (name) => `Sign in from the ${name} CLI, then re-check.`,
};

function StatusTitle({ tone, label }: { readonly tone: AuthTone; readonly label: string }) {
  return (
    <span className="flex items-center gap-2">
      <AuthDot tone={tone} className="size-2" />
      {label}
    </span>
  );
}

function CommandPill({ command }: { readonly command: string }) {
  return (
    <div className="-mt-0.5 px-4 pb-3">
      <div className="flex min-w-0 items-center gap-2 rounded-control bg-fg/[0.045] px-3 py-1.5">
        <Icon icon={TerminalIcon} className="size-3.5 shrink-0 text-fg-muted" />
        <code className="min-w-0 flex-1 py-0.5 font-mono text-label wrap-anywhere text-fg select-all">
          {command}
        </code>
        <CopyCodeButton code={command} />
      </div>
    </div>
  );
}

function RecheckButton({ onRecheck }: { readonly onRecheck: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);

  return (
    <Button
      variant="secondary"
      size="md"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void onRecheck().finally(() => setBusy(false));
      }}
    >
      <Icon icon={RefreshIcon} className={cn(busy && "motion-safe:animate-spin")} />
      Re-check
    </Button>
  );
}

function ApiKeyOption({
  provider,
  spec,
  open,
  onOpenChange,
  onSaved,
}: {
  readonly provider: ProviderSnapshot;
  readonly spec: ProviderApiKeySpec;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved: (info: ProviderAuthInfo) => void;
}) {
  return (
    <MorphHeight>
      {open ? (
        <ProviderApiKeyForm
          providerId={provider.id}
          spec={spec}
          help={apiKeyHelp(provider.kind)}
          autoFocus
          onSaved={onSaved}
          onCancel={() => onOpenChange(false)}
        />
      ) : (
        <button
          type="button"
          tabIndex={0}
          onClick={() => onOpenChange(true)}
          className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-left text-label text-fg-secondary outline-none transition-colors duration-(--dur-hover) hover:bg-fg/[0.025] hover:text-fg focus-visible:shadow-[inset_0_0_0_2px_var(--color-edge-strong)]"
        >
          <Icon icon={KeyIcon} className="size-3.5" />
          <span className="flex-1">Use an API key instead</span>
          <Icon icon={ChevronRightIcon} className="size-3.5 text-fg-faint" />
        </button>
      )}
    </MorphHeight>
  );
}

function PanelRows({
  panel,
  provider,
  scope,
  onRecheck,
  keyFormOpen,
  setKeyFormOpen,
  setConfirm,
}: {
  readonly panel: AuthPanel;
  readonly provider: ProviderSnapshot;
  readonly scope: ProviderAuthScopeValue;
  readonly onRecheck: () => Promise<void>;
  readonly keyFormOpen: boolean;
  readonly setKeyFormOpen: (open: boolean) => void;
  readonly setConfirm: (confirm: Confirm) => void;
}) {
  const name = provider.name;
  const recheck = <RecheckButton onRecheck={onRecheck} />;
  const signIn = (label: string, variant: "primary" | "ghost") => (
    <Button
      variant={variant}
      size="md"
      className={cn(variant === "primary" && "font-medium")}
      onClick={() => scope.openSignIn(provider.id)}
    >
      {label}
    </Button>
  );
  const saved = (info: ProviderAuthInfo) => {
    setKeyFormOpen(false);
    scope.replace(info);
    scope.sync(provider.id);
  };
  const keyOption = (spec: ProviderApiKeySpec | null): ReactNode =>
    spec !== null && (
      <ApiKeyOption
        provider={provider}
        spec={spec}
        open={keyFormOpen}
        onOpenChange={setKeyFormOpen}
        onSaved={saved}
      />
    );

  switch (panel.kind) {
    case "checking":
      return (
        <SettingsRow
          title={<StatusTitle tone="pending" label="Checking…" />}
          description={`Scuttle is checking how ${name} is signed in.`}
        />
      );
    case "disabled":
      return (
        <SettingsRow
          title={<StatusTitle tone="neutral" label="Disabled" />}
          description={`Turn on ${name} to sign in.`}
        />
      );
    case "not_installed":
      return (
        <div>
          <SettingsRow
            title={<StatusTitle tone="neutral" label="Not installed" />}
            description={`Install the ${name} CLI, then re-check.`}
            control={recheck}
          />
          {panel.command !== null && <CommandPill command={panel.command} />}
        </div>
      );
    case "error":
      return (
        <>
          <div>
            <SettingsRow
              title={<StatusTitle tone="danger" label="Couldn't check sign-in" />}
              control={recheck}
            />
            <ProviderErrorDetail message={panel.message} className="mx-4 mb-3" />
          </div>
          {keyOption(panel.apiKey)}
        </>
      );
    case "signed_out": {
      if (panel.login === "none" && panel.apiKey !== null) {
        return (
          <>
            <SettingsRow
              title={<StatusTitle tone="warning" label="Not signed in" />}
              description={`Add an API key to use ${name}.`}
            />
            <ProviderApiKeyForm
              providerId={provider.id}
              spec={panel.apiKey}
              help={apiKeyHelp(provider.kind)}
              onSaved={saved}
            />
          </>
        );
      }

      const description = SIGNED_OUT_HINT[panel.login](name);

      return (
        <>
          <div>
            <SettingsRow
              title={<StatusTitle tone="warning" label="Not signed in" />}
              description={description}
              control={panel.login === "cli" ? signIn("Sign in", "primary") : recheck}
            />
            {panel.login === "terminal" && panel.command !== null && (
              <CommandPill command={panel.command} />
            )}
          </div>
          {keyOption(panel.apiKey)}
        </>
      );
    }
    case "connected_account":
      return (
        <SettingsRow
          title={<StatusTitle tone="success" label="Connected" />}
          description={panel.account ?? "Signed in with your account."}
          control={
            <div className={GHOST_ACTIONS}>
              {panel.reauthenticate && signIn("Re-authenticate", "ghost")}
              {panel.signOut && (
                <Button variant="ghost" size="md" onClick={() => setConfirm("sign_out")}>
                  Sign out
                </Button>
              )}
            </div>
          }
        />
      );
    case "connected_api_key": {
      const savedAt = panel.key === null ? "" : formatSavedAt(panel.key.savedAt, new Date());
      return (
        <>
          <SettingsRow
            title={<StatusTitle tone="success" label="Connected with an API key" />}
            description={
              panel.key === null ? undefined : (
                <span className="flex flex-wrap gap-x-3 tabular-nums">
                  <span>{panel.key.masked}</span>
                  {savedAt !== "" && <span>Saved {savedAt}</span>}
                </span>
              )
            }
            control={
              <div className={GHOST_ACTIONS}>
                {panel.spec !== null && !keyFormOpen && (
                  <Button variant="ghost" size="md" onClick={() => setKeyFormOpen(true)}>
                    Update key
                  </Button>
                )}
                {panel.signOut && (
                  <Button
                    variant="ghost"
                    size="md"
                    className="text-danger hover:text-danger"
                    onClick={() => setConfirm("remove_key")}
                  >
                    Remove
                  </Button>
                )}
              </div>
            }
          />
          {panel.spec !== null && keyFormOpen && keyOption(panel.spec)}
        </>
      );
    }
  }
}

const CONFIRM_COPY = {
  sign_out: {
    title: (name: string) => `Sign out of ${name}?`,
    description: (name: string) => `${name} stops working in Scuttle until you sign in again.`,
    confirmLabel: "Sign out",
    run: (scope: ProviderAuthScopeValue, providerId: string) => scope.authApi.signOut(providerId),
  },
  remove_key: {
    title: (name: string) => `Remove the ${name} API key?`,
    description: (name: string) =>
      `Scuttle deletes the saved key. Add a new key or sign in to keep using ${name}.`,
    confirmLabel: "Remove key",
    run: (scope: ProviderAuthScopeValue, providerId: string) =>
      scope.authApi.removeApiKey(providerId),
  },
} as const;

function SignInRows({
  provider,
  info,
  scope,
}: {
  readonly provider: ProviderSnapshot;
  readonly info: ProviderAuthInfo;
  readonly scope: ProviderAuthScopeValue;
}) {
  const [keyFormOpen, setKeyFormOpen] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [recheckError, setRecheckError] = useState<string | null>(null);
  const copy = CONFIRM_COPY[confirm ?? "sign_out"];

  const recheck = async () => {
    setRecheckError(null);
    try {
      await scope.recheck(provider.id);
    } catch (cause) {
      setRecheckError(describeApiError(cause, `Couldn't re-check ${provider.name}.`));
    }
  };

  return (
    <>
      <PanelRows
        panel={authPanel(info, provider.setupHint ?? null)}
        provider={provider}
        scope={scope}
        onRecheck={recheck}
        keyFormOpen={keyFormOpen}
        setKeyFormOpen={setKeyFormOpen}
        setConfirm={setConfirm}
      />
      {recheckError !== null && (
        <div className="px-4 py-2.5">
          <DialogAlert message={recheckError} wrap />
        </div>
      )}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={copy.title(provider.name)}
        description={copy.description(provider.name)}
        confirmLabel={copy.confirmLabel}
        onConfirm={async () => {
          scope.replace(await copy.run(scope, provider.id));
          void recheck();
        }}
      />
    </>
  );
}

export function ProviderSignInRows({ provider }: { readonly provider: ProviderSnapshot }) {
  const scope = useProviderAuth();
  if (scope === null) return null;
  const list = scope.list;
  const info = list.kind === "ready" ? list.infos.get(provider.id) : null;
  if (info === undefined) return null;

  return (
    <>
      {list.kind === "loading" && (
        <SettingsRow title={<StatusTitle tone="pending" label="Checking sign-in…" />} />
      )}
      {list.kind === "failed" && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
          <div className="min-w-0 flex-1 basis-56">
            <DialogAlert message={list.message} wrap />
          </div>
          <Button variant="secondary" size="md" onClick={() => void scope.reload()}>
            Retry
          </Button>
        </div>
      )}
      {info !== null && <SignInRows provider={provider} info={info} scope={scope} />}
    </>
  );
}
