import { DangerTriangle as DangerTriangleIcon, Search as SearchIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { ForgeStatus, Project } from "@scuttle/contracts";
import { type KeyboardEvent, useId, useState } from "react";
import { GitInput } from "@/components/git/fields.tsx";
import { ForgeLogo } from "@/components/git/ForgeLogo.tsx";
import { getGitApi } from "@/components/git/gitApi.ts";
import { GithubSignIn } from "@/components/git/GithubSignIn.tsx";
import { useGithubForge } from "@/components/git/useGithubForge.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { PlaceholderRows } from "@/components/ui/SkeletonSamples.tsx";
import { useCloneParent } from "./AddProjectSources.tsx";
import { GitHubRepoRow } from "./GitHubRepoRow.tsx";
import { cloneDestination } from "./githubRepos.ts";
import { type RepoSearch, useGithubRepoSearch } from "./useGithubRepoSearch.ts";

type CloneState =
  | { readonly kind: "idle" }
  | { readonly kind: "cloning" }
  | { readonly kind: "error"; readonly message: string };

const IDLE: CloneState = { kind: "idle" };

interface PathDraft {
  readonly repo: string;
  readonly value: string;
}

function SignInPrompt({
  oauthAvailable,
  onSignedIn,
}: {
  readonly oauthAvailable: boolean;
  readonly onSignedIn: (status: ForgeStatus) => void;
}) {
  return (
    <div className="flex min-h-72 flex-col items-center justify-center gap-3 border-t border-dialog-line px-8 py-6 text-center">
      <ForgeLogo forge="github" className="size-5" />
      <div>
        <p className="text-body font-medium text-fg">Connect GitHub to clone a repository</p>
        <p className="mt-0.5 text-meta text-pretty text-fg-muted">
          Sign in once and your repositories show up here.
        </p>
      </div>
      <GithubSignIn
        oauthAvailable={oauthAvailable}
        onSignedIn={onSignedIn}
        align="center"
        className="max-w-80"
      />
    </div>
  );
}

function ListMessage({ result, query }: { readonly result: RepoSearch; readonly query: string }) {
  if (result.kind === "loading") return <PlaceholderRows count={8} />;
  if (result.kind === "error") {
    return (
      <p
        role="alert"
        className="grid h-full place-items-center px-6 text-center text-label text-danger"
      >
        {result.message}
      </p>
    );
  }
  if (result.kind !== "ready" || result.items.length > 0) return null;

  return (
    <p className="grid h-full place-items-center px-6 text-center text-label text-fg-muted">
      {query.length > 0
        ? `No repositories match “${query}”.`
        : "No repositories on this account yet."}
    </p>
  );
}

export function GitHubRepoPicker({ onAdded }: { readonly onAdded: (project: Project) => void }) {
  const cloneParent = useCloneParent();
  const baseId = useId();
  const [query, setQuery] = useState("");
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [pathDraft, setPathDraft] = useState<PathDraft | null>(null);
  const [clone, setClone] = useState<CloneState>(IDLE);
  const { github, setGithub } = useGithubForge();
  const forgeSignedOut = github !== null && !github.connected;
  const search = useGithubRepoSearch(query, !forgeSignedOut);
  const signedOut = forgeSignedOut || search.result.kind === "signed-out";

  const repos = search.result.kind === "ready" ? search.result.items : [];
  const matchIndex = repos.findIndex((repo) => repo.fullName === selectedName);
  const activeIndex = matchIndex >= 0 ? matchIndex : repos.length > 0 ? 0 : null;
  const selected = activeIndex === null ? undefined : repos[activeIndex];
  const destination =
    selected === undefined
      ? ""
      : pathDraft?.repo === selected.fullName
        ? pathDraft.value
        : cloneDestination(pathDraft?.value ?? "", selected.name, cloneParent);
  const cloning = clone.kind === "cloning";
  const canClone = selected !== undefined && destination.trim().length > 0 && !cloning;

  const rowId = (index: number) => `${baseId}-repo-${index}`;
  const moveTo = (index: number) => {
    const repo = repos[index];
    if (repo === undefined) return;
    setSelectedName(repo.fullName);
    document.getElementById(rowId(index))?.scrollIntoView({ block: "nearest" });
  };

  const signedIn = (status: ForgeStatus) => {
    setGithub(status);
    search.reload();
  };

  const cloneSelected = async () => {
    if (!canClone) return;
    setClone({ kind: "cloning" });
    try {
      const api = await getGitApi();
      const project = await api.cloneGithubRepo({
        fullName: selected.fullName,
        destination: destination.trim(),
      });
      setClone(IDLE);
      onAdded(project);
    } catch (error) {
      setClone({
        kind: "error",
        message: describeApiError(error, `Couldn’t clone ${selected.fullName}.`),
      });
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (activeIndex === null) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveTo(Math.min(activeIndex + 1, repos.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveTo(Math.max(activeIndex - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      void cloneSelected();
    }
  };

  return (
    <>
      <div className="flex h-11 shrink-0 items-center gap-2.5 px-3.5">
        <Icon icon={SearchIcon} className="size-[1.0625rem] shrink-0 text-fg-muted" />
        <input
          type="text"
          role="combobox"
          aria-label="Search GitHub repositories"
          aria-expanded={!signedOut}
          aria-controls={`${baseId}-list`}
          aria-activedescendant={activeIndex === null ? undefined : rowId(activeIndex)}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          disabled={signedOut}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelectedName(null);
            if (clone.kind === "error") setClone(IDLE);
          }}
          onKeyDown={onKeyDown}
          placeholder="Search your repositories or paste owner/repo…"
          className="min-w-0 flex-1 bg-transparent text-body text-fg outline-none placeholder:text-fg-muted disabled:opacity-50"
        />
        {search.pending && !signedOut && (
          <DotSpinner variant="loading" label="Loading repositories" className="text-fg-muted" />
        )}
      </div>

      {signedOut ? (
        <SignInPrompt oauthAvailable={github?.oauthAvailable ?? false} onSignedIn={signedIn} />
      ) : (
        <>
          <div
            id={`${baseId}-list`}
            role="listbox"
            aria-label="GitHub repositories"
            aria-busy={search.result.kind === "loading"}
            className="relative h-72 shrink-0 overflow-y-auto overscroll-contain border-t border-dialog-line p-1.5"
          >
            {repos.map((repo, index) => (
              <GitHubRepoRow
                key={repo.fullName}
                id={rowId(index)}
                repo={repo}
                active={index === activeIndex}
                onSelect={() => setSelectedName(repo.fullName)}
                onClone={() => void cloneSelected()}
              />
            ))}
            <ListMessage result={search.result} query={query.trim()} />
          </div>

          {clone.kind === "error" && (
            <p
              role="alert"
              className="flex shrink-0 items-center gap-2 border-t border-dialog-line px-3.5 py-2 text-label text-danger"
            >
              <Icon icon={DangerTriangleIcon} className="size-[0.9375rem] shrink-0" />
              <span className="min-w-0 flex-1 break-words">{clone.message}</span>
            </p>
          )}

          <footer className="flex h-14 shrink-0 items-center gap-3 border-t border-dialog-line px-3.5">
            <label className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="shrink-0 text-label text-fg-muted">Clone into</span>
              <GitInput
                value={destination}
                disabled={selected === undefined || cloning}
                placeholder={`${cloneParent}/repository`}
                onChange={(event) =>
                  selected !== undefined &&
                  setPathDraft({ repo: selected.fullName, value: event.target.value })
                }
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  void cloneSelected();
                }}
                className="min-w-0 flex-1 font-mono"
              />
            </label>
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={!canClone}
              onClick={() => void cloneSelected()}
              className="shrink-0"
            >
              {cloning && <DotSpinner variant="working" label="Cloning" />}
              Clone & add
            </Button>
          </footer>
        </>
      )}
    </>
  );
}
