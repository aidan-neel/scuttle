import { describeApiError } from "@scuttle/client-runtime";
import type { ForgeKind, ForgeStatus } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { cn } from "@/lib/utils";
import { type Feedback, FeedbackLine, GitInput } from "./fields.tsx";
import { FORGE_NAME } from "./ForgeLogo.tsx";
import { getGitApi } from "./gitApi.ts";

const TOKEN_SCOPE = { github: "repo", gitlab: "api" } as const;

export function ForgeTokenForm({
  forge,
  onConnected,
  showTitle = true,
  className,
}: {
  readonly forge: ForgeKind;
  readonly onConnected: (status: ForgeStatus) => void;
  readonly showTitle?: boolean;
  readonly className?: string;
}) {
  const [token, setToken] = useState("");
  const [host, setHost] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const isGitlab = forge === "gitlab";

  const submit = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const api = await getGitApi();
      const trimmedHost = host.trim();
      const next = await api.connectForgeToken({
        forge,
        token: token.trim(),
        ...(trimmedHost.length > 0 ? { host: trimmedHost } : {}),
      });
      setToken("");
      onConnected(next);
    } catch (error) {
      setFeedback({ tone: "error", text: describeApiError(error, "Could not save the token.") });
    }
    setBusy(false);
  };

  return (
    <form
      className={cn("space-y-2 text-left", className)}
      onSubmit={(event) => {
        event.preventDefault();
        if (token.trim().length > 0) void submit();
      }}
    >
      {showTitle && <div className="text-body text-fg">Personal access token</div>}
      <div className="text-label text-fg-muted">
        Requires <code className="font-mono">{TOKEN_SCOPE[forge]}</code> scope.
      </div>
      <div className="flex flex-wrap gap-2 pt-1">
        {isGitlab && (
          <GitInput
            value={host}
            onChange={(event) => setHost(event.target.value)}
            placeholder="gitlab.com"
            aria-label="GitLab host"
            className="font-mono sm:w-44"
          />
        )}
        <GitInput
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder={isGitlab ? "glpat-…" : "ghp_… or github_pat_…"}
          aria-label={`${FORGE_NAME[forge]} access token`}
          className="min-w-0 flex-1 basis-48 font-mono"
        />
        <Button type="submit" size="lg" disabled={busy || token.trim().length === 0}>
          {busy ? "Checking…" : "Connect"}
        </Button>
      </div>
      <FeedbackLine feedback={feedback} />
    </form>
  );
}
