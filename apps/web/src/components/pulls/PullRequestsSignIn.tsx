import type { ForgeStatus } from "@scuttle/contracts";
import { ForgeLogo } from "@/components/git/ForgeLogo.tsx";
import { GithubSignIn } from "@/components/git/GithubSignIn.tsx";

export function PullRequestsSignIn({
  oauthAvailable,
  onSignedIn,
}: {
  readonly oauthAvailable: boolean;
  readonly onSignedIn: (status: ForgeStatus) => void;
}) {
  return (
    <div className="px-4 pt-3">
      <section
        aria-label="Sign in to GitHub"
        className="flex flex-col items-center gap-3 rounded-control border border-edge bg-panel px-4 py-5 text-center"
      >
        <ForgeLogo forge="github" className="size-5" />
        <div>
          <p className="text-body font-medium text-fg">Sign in to GitHub</p>
          <p className="mt-0.5 max-w-96 text-meta text-pretty text-fg-muted">
            Scuttle needs a GitHub sign-in to load pull requests for your projects.
          </p>
        </div>
        <GithubSignIn
          oauthAvailable={oauthAvailable}
          onSignedIn={onSignedIn}
          align="center"
          className="max-w-96"
        />
      </section>
    </div>
  );
}
