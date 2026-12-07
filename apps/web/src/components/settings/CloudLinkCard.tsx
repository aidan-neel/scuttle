import { Check as CheckIcon, Copy as CopyIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { cloudInstallCommand, normalizePairingCode } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { type Feedback, GitInput } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getCloudApi } from "./cloudClient.ts";
import { formatPairingInput } from "./cloudFormat.ts";
import { CloudFeedbackRow } from "./CloudFeedback.tsx";
import { SettingsGroup } from "./primitives.tsx";

const COPIED_MS = 2000;

const STEPS = [
  "Run the command on the machine you want to link.",
  "It installs the scuttle CLI and prints a pairing code.",
  "Enter that code here to link the machine to your account.",
] as const;

function InstallCommand({ command }: { readonly command: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setFailed(false);
      setCopied(true);
    } catch {
      setFailed(true);
    }
  };

  return (
    <div className="min-w-0 space-y-1.5 px-4 py-3">
      <div className="flex min-w-0 items-center gap-1 rounded-control bg-chrome py-1 pr-1 shadow-raised">
        <code
          tabIndex={0}
          aria-label="Install command"
          className="min-w-0 flex-1 overflow-x-auto py-1 pl-2.5 font-mono text-label whitespace-nowrap text-fg outline-none select-all focus-visible:shadow-focus"
        >
          {command}
        </code>
        <Button variant="ghost" size="sm" onClick={() => void copy()}>
          <Icon icon={copied ? CheckIcon : CopyIcon} />
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {failed && (
        <p role="alert" className="text-label text-danger">
          Could not copy. Select the command and copy it by hand.
        </p>
      )}
    </div>
  );
}

export function CloudLinkCard({
  cloudUrl,
  signedIn,
  onLinked,
}: {
  readonly cloudUrl: string;
  readonly signedIn: boolean;
  readonly onLinked: () => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const link = async () => {
    const pairingCode = normalizePairingCode(code);
    if (pairingCode === null) {
      setFeedback({
        tone: "error",
        text: "Enter the 8-character code that scuttle pair printed, like ABCD-EFGH.",
      });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const api = await getCloudApi();
      const { environment } = await api.approvePairing({ code: pairingCode });
      setCode("");
      setFeedback({ tone: "ok", text: `Linked ${environment.name}.` });
      onLinked();
    } catch (error) {
      setFeedback({ tone: "error", text: describeApiError(error, "Could not link the machine.") });
    }
    setBusy(false);
  };

  return (
    <SettingsGroup title="Link an environment">
      <ol className="list-inside list-decimal space-y-0.5 px-4 py-3 text-label text-fg-muted">
        {STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <InstallCommand command={cloudInstallCommand(cloudUrl)} />
      <form
        className="flex flex-wrap items-end gap-2 px-4 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          void link();
        }}
      >
        <label className="min-w-0 flex-1 basis-48 space-y-1">
          <span className="block text-body text-fg">Pairing code</span>
          <GitInput
            value={code}
            onChange={(event) => setCode(formatPairingInput(event.target.value))}
            placeholder="XXXX-XXXX"
            disabled={!signedIn}
            className="font-mono tracking-[0.12em] uppercase"
          />
        </label>
        <Button type="submit" size="lg" disabled={!signedIn || busy || code.length === 0}>
          {busy ? "Linking…" : "Link machine"}
        </Button>
      </form>
      {!signedIn && (
        <p className="px-4 py-2.5 text-label text-fg-muted">Sign in to link a machine.</p>
      )}
      <CloudFeedbackRow feedback={feedback} />
    </SettingsGroup>
  );
}
