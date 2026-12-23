import {
  contextWindowFor,
  type GitBranchInfo,
  type InteractionMode,
  type RuntimeMode,
} from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { threadDestination } from "@/lib/workspaceScope.ts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { motion, useReducedMotion } from "motion/react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useDeferredReady } from "@/components/ui/useDeferredReady.ts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  Composer,
  type ComposerHandle,
  type ComposerSubmitPayload,
} from "@/components/home/Composer.tsx";
import type { ComposerSubmitOutcome } from "@/components/home/ComposerBottomBar.tsx";
import { HomeHero } from "@/components/home/HomeHero.tsx";
import { NewThreadEnvironmentPill } from "@/components/home/ComposerEnvironmentPill.tsx";
import { warmHomeListing } from "@/components/home/useFolderListings.ts";
import { useWarmListings } from "@/components/home/useWarmListings.ts";
import { useNewThreadCheckout } from "@/components/home/NewThreadCheckout.tsx";
import {
  type EnvironmentPick,
  FOLLOW_PROJECT,
  newThreadEnvironment,
  projectsOn,
  resolveNewThreadTarget,
  scratchProjectOn,
} from "@/components/home/newThreadTarget.ts";
import { useComposerFocusRetention } from "@/components/home/useComposerFocusRetention.ts";
import {
  readCompactAtOverride,
  useDitherBackground,
  usePreferences,
  writePreference,
} from "@/components/settings/preferences.ts";
import { COMPOSER_ID } from "@/components/shell/composerIds.ts";
import { LazyAddProjectDialog } from "@/components/shell/lazyDialogs.ts";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { easeOut } from "@/lib/motion.ts";
import { useRenderMode } from "@/lib/renderMode.ts";
import { registerHomeComposer } from "@/lens/homeDraftBridge.ts";
import { useEnvironmentProviders } from "@/lib/useEnvironmentProviders.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

const LazyHomeBackdrop = lazy(() =>
  import("@/components/backdrop/HomeBackdrop.tsx").then((m) => ({
    default: m.HomeBackdrop,
  })),
);

export const Route = createFileRoute("/")({ component: HomePage });

export function HomePage() {
  const navigate = useNavigate();
  const projects = useWorkspaceSelector((s) => s.projects);
  const threads = useWorkspaceSelector((s) => s.threads);
  const agents = useWorkspaceSelector((s) => s.agents);
  const selectedProjectId = useWorkspaceSelector((s) => s.selectedProjectId);
  const branchesByProject = useWorkspaceSelector((s) => s.branchesByProject);
  const {
    selectProject,
    loadBranches,
    setDefaultModelSelection,
    createThread,
    ensureScratchProject,
    listDirectory,
  } = useWorkspaceActions();

  const ditherBackground = useDitherBackground();
  const [interactionMode, setInteractionMode] = useState<InteractionMode>("default");
  const runtimeMode = usePreferences().newThreadRuntimeMode;
  const setRuntimeMode = (mode: RuntimeMode) => writePreference("newThreadRuntimeMode", mode);
  const [branch, setBranch] = useState<string>("main");
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [scratchChosen, setScratchChosen] = useState(false);
  const [environmentPick, setEnvironmentPick] = useState<EnvironmentPick>(FOLLOW_PROJECT);
  const canvasRef = useRef<HTMLElement | null>(null);
  const composerRef = useRef<ComposerHandle | null>(null);
  useComposerFocusRetention(COMPOSER_ID, canvasRef);

  useEffect(() => {
    const handle = composerRef.current;
    if (handle === null) return;
    return registerHomeComposer(handle);
  }, []);

  const openAddProject = () => {
    warmHomeListing(listDirectory);
    setAddProjectOpen(true);
  };

  const environment = newThreadEnvironment(environmentPick, projects, selectedProjectId);
  const { providers, defaultModelSelection } = useEnvironmentProviders(environment?.id ?? null);
  const [remoteModelOverride, setRemoteModelOverride] = useState<{
    readonly envId: string;
    readonly selection: typeof defaultModelSelection;
  } | null>(null);
  const activeModelSelection =
    environment !== null && remoteModelOverride?.envId === environment.id
      ? remoteModelOverride.selection
      : defaultModelSelection;
  const environmentProjects = projectsOn(projects, environment);
  const target = resolveNewThreadTarget({
    projects: environmentProjects,
    selectedProjectId,
    scratchChosen,
  });
  const activeProject = target.kind === "project" ? target.project : null;
  const checkout = useNewThreadCheckout(activeProject);

  const filesRoot = target.project?.path;

  useWarmListings(listDirectory, filesRoot);

  useEffect(() => {
    if (!activeProject) return;
    if (!activeProject.isGitRepo) {
      setBranch(activeProject.defaultBranch);
      return;
    }
    let cancelled = false;
    void loadBranches(activeProject.id)
      .then((list) => {
        if (cancelled) return;
        const preferred =
          list.find((b) => b.isCurrent)?.name ??
          list.find((b) => b.isDefault)?.name ??
          list[0]?.name ??
          activeProject.defaultBranch;
        setBranch(preferred);
      })
      .catch(() => {
        if (!cancelled) setBranch(activeProject.defaultBranch);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProject?.id]);

  const loadedBranches = activeProject ? (branchesByProject[activeProject.id] ?? []) : [];
  const branches: ReadonlyArray<GitBranchInfo> =
    loadedBranches.length > 0
      ? loadedBranches
      : [
          {
            name: activeProject?.defaultBranch ?? "main",
            isCurrent: false,
            isDefault: true,
            isWorktree: false,
          },
        ];
  const effectiveBranch = branches.some((b) => b.name === branch)
    ? branch
    : (branches[0]?.name ?? "main");

  const handleSubmit = async (
    payload: ComposerSubmitPayload,
  ): Promise<ComposerSubmitOutcome | void> => {
    setSubmitError(null);
    try {
      const project = target.project ?? (await ensureScratchProject(environment?.id ?? null));
      if (activeProject === null) selectProject(project.id);
      const compactAtTokens = readCompactAtOverride(contextWindowFor(payload.modelSelection.model));
      const detail = await createThread({
        projectId: project.id,
        prompt: payload.prompt,
        ...(activeProject === null
          ? { runtime: "local", branch: project.defaultBranch }
          : checkout.fields(effectiveBranch)),
        modelSelection: payload.modelSelection,
        runtimeMode,
        interactionMode,
        ...(compactAtTokens === null ? {} : { compactAtTokens }),
        ...(environment === null ? {} : { environmentId: environment.id }),
        ...(payload.attachments.length > 0 ? { attachments: [...payload.attachments] } : {}),
        ...(payload.promptChips.length > 0 ? { promptChips: [...payload.promptChips] } : {}),
      });
      await navigate(threadDestination(detail.thread));
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Failed to start thread.");
      return { kind: "failed" };
    }
  };

  const renderMode = useRenderMode();
  const software = renderMode === "software";
  const backdropReady = useDeferredReady(ditherBackground && renderMode === "hardware");
  const reducedMotion = useReducedMotion() === true;
  const agentByThread = new Map(agents.map((a) => [a.primaryThreadId, a] as const));
  const leadAgent =
    agents.find((a) => activeProject !== null && a.projectId === activeProject.id) ?? agents[0];
  const waitingThreads = threads
    .filter((t) => t.settledAt === undefined && t.status.kind === "needs-input")
    .slice(0, 4);
  const homePlaceholder =
    leadAgent !== undefined
      ? `Ask ${leadAgent.name} to build, fix or investigate`
      : "Ask anything, / for commands, @ for context";

  return (
    <div className="group/home relative flex min-h-0 flex-1 flex-col">
      {backdropReady && (
        <motion.div
          initial={reducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.48, ease: easeOut }}
          className="pointer-events-none absolute inset-x-0 -top-[var(--workspace-tab-bar-height,0px)] bottom-0 -z-10 overflow-hidden"
        >
          <Suspense fallback={null}>
            <LazyHomeBackdrop />
          </Suspense>
        </motion.div>
      )}
      <section
        ref={canvasRef}
        className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 py-12"
      >
        <h1 className="sr-only">New thread</h1>
        <motion.div
          initial={software ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={
            software ? { duration: 0 } : { duration: reducedMotion ? 0.16 : 0.36, ease: easeOut }
          }
          className="my-auto w-full max-w-[46rem] shrink-0"
        >
          {submitError && (
            <div className="mb-3 rounded-card bg-danger/12 px-3.5 py-2.5 text-label text-danger">
              {submitError}
            </div>
          )}
          <HomeHero
            leadAgent={leadAgent}
            projects={environmentProjects}
            activeProject={activeProject}
            onSelectProject={(project) => {
              setScratchChosen(false);
              selectProject(project.id);
            }}
            onSelectScratch={() => {
              const scratch = scratchProjectOn(projects, environment);
              setScratchChosen(scratch === null);
              if (scratch !== null) selectProject(scratch.id);
            }}
            onAddProject={openAddProject}
          />
          <Composer
            ref={composerRef}
            draftKey="home"
            placeholder={homePlaceholder}
            providers={providers}
            modelSelection={activeModelSelection}
            onModelSelectionChange={(selection) => {
              if (environment !== null) {
                setRemoteModelOverride({ envId: environment.id, selection });
              } else {
                setDefaultModelSelection(selection);
              }
            }}
            onSubmit={handleSubmit}
            interactionMode={interactionMode}
            onInteractionModeChange={setInteractionMode}
            runtimeMode={runtimeMode}
            onRuntimeModeChange={setRuntimeMode}
            environment={
              <NewThreadEnvironmentPill
                value={environment}
                onValueChange={(binding) => setEnvironmentPick({ kind: "chosen", binding })}
              />
            }
            filesRoot={filesRoot}
          />
          {waitingThreads.length > 0 && (
            <div className="mt-6 flex flex-col gap-1">
              {waitingThreads.map((item) => {
                const owner = agentByThread.get(item.id) ?? leadAgent;
                const openWaiting = () =>
                  void navigate(
                    owner !== undefined && owner.primaryThreadId === item.id
                      ? { to: "/bots/$agentId", params: { agentId: owner.id } }
                      : threadDestination(item),
                  );
                return (
                  <div
                    key={item.id}
                    className="flex min-h-11 items-center gap-3 rounded-card px-2 py-1.5 transition-colors duration-(--dur-hover) hover:bg-fg/4"
                  >
                    {owner !== undefined ? (
                      <BotIdenticon
                        avatar={botAvatarFor(owner)}
                        size="sm"
                        className="size-5 shrink-0"
                      />
                    ) : (
                      <span
                        aria-hidden
                        className="size-2 shrink-0 rotate-45 rounded-[1px] bg-attention"
                      />
                    )}
                    <button
                      type="button"
                      tabIndex={0}
                      onClick={openWaiting}
                      className="min-w-0 flex-1 truncate text-left text-[0.875rem] font-medium text-fg outline-none focus-visible:shadow-focus"
                    >
                      {item.title}
                    </button>
                    <Button type="button" variant="secondary" size="sm" onClick={openWaiting}>
                      Review
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </motion.div>
        <LazyMount when={addProjectOpen} onDismiss={() => setAddProjectOpen(false)}>
          <LazyAddProjectDialog open={addProjectOpen} onOpenChange={setAddProjectOpen} />
        </LazyMount>
      </section>
    </div>
  );
}
