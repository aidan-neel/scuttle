import {
  contextWindowFor,
  type GitBranchInfo,
  type InteractionMode,
  type Project,
  type RuntimeMode,
} from "@scuttle/contracts";
import { describeApiError } from "@scuttle/client-runtime";
import { agentLocation, threadDestination } from "@/lib/workspaceScope.ts";
import { createFileRoute, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { motion, useReducedMotion } from "motion/react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useDeferredReady } from "@/components/ui/useDeferredReady.ts";
import {
  Composer,
  type ComposerHandle,
  type ComposerSubmitPayload,
} from "@/components/home/Composer.tsx";
import type { ComposerSubmitOutcome } from "@/components/home/ComposerBottomBar.tsx";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { NewThreadEnvironmentPill } from "@/components/home/ComposerEnvironmentPill.tsx";
import { warmHomeListing } from "@/components/home/useFolderListings.ts";
import { useWarmListings } from "@/components/home/useWarmListings.ts";
import { useNewThreadCheckout } from "@/components/home/NewThreadCheckout.tsx";
import {
  type EnvironmentPick,
  FOLLOW_PROJECT,
  type HomeTargetOverride,
  resolveHomeTargetMode,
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
  const router = useRouter();
  const isExplicitNewThread = useRouterState({
    select: (s) => s.location.state.newThread === true,
  });
  const [override, setOverride] = useState<HomeTargetOverride>("auto");
  // Re-selecting Home or New thread can reuse the same history key.
  useEffect(
    () =>
      router.subscribe("onBeforeNavigate", ({ toLocation }) => {
        if (toLocation.pathname === "/") setOverride("auto");
      }),
    [router],
  );
  const agents = useWorkspaceSelector((s) => s.agents);
  const defaultAgent = agents.find((agent) => agent.isDefault) ?? null;
  const master =
    resolveHomeTargetMode(defaultAgent, isExplicitNewThread, override) === "master-agent"
      ? defaultAgent
      : null;
  const primaryThread = useWorkspaceSelector(
    (s) => master && s.threads.find((thread) => thread.id === master.primaryThreadId),
  );
  const projects = useWorkspaceSelector((s) => s.projects);
  const selectedProjectId = useWorkspaceSelector((s) => s.selectedProjectId);
  const branchesByProject = useWorkspaceSelector((s) => s.branchesByProject);
  const {
    selectProject,
    loadBranches,
    setDefaultModelSelection,
    createThread,
    updateAgent,
    updateThread,
    sendTurn,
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

  const chooseProject = (project: Project) => {
    setOverride("project");
    setEnvironmentPick(FOLLOW_PROJECT);
    setScratchChosen(false);
    selectProject(project.id);
  };

  const openAddProject = () => {
    warmHomeListing(listDirectory);
    setAddProjectOpen(true);
  };

  const environment = master
    ? null
    : newThreadEnvironment(environmentPick, projects, selectedProjectId);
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
  const activeProject = !master && target.kind === "project" ? target.project : null;
  const checkout = useNewThreadCheckout(activeProject);

  const filesRoot = master?.projectPath ?? target.project?.path;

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
      const turn = {
        prompt: payload.prompt,
        modelSelection: payload.modelSelection,
        ...(payload.attachments.length > 0 ? { attachments: [...payload.attachments] } : {}),
        ...(payload.promptChips.length > 0 ? { promptChips: [...payload.promptChips] } : {}),
      };
      if (master) {
        if (
          primaryThread?.interactionMode !== interactionMode ||
          primaryThread.runtimeMode !== runtimeMode
        ) {
          await updateThread(master.primaryThreadId, { interactionMode, runtimeMode });
        }
        await sendTurn(master.primaryThreadId, turn);
        await navigate(agentLocation(master.id));
        return;
      }
      const project = target.project ?? (await ensureScratchProject(environment?.id ?? null));
      if (activeProject === null) selectProject(project.id);
      const compactAtTokens = readCompactAtOverride(contextWindowFor(payload.modelSelection.model));
      const detail = await createThread({
        projectId: project.id,
        ...turn,
        ...(activeProject === null
          ? { runtime: "local", branch: project.defaultBranch }
          : checkout.fields(effectiveBranch)),
        runtimeMode,
        interactionMode,
        ...(compactAtTokens === null ? {} : { compactAtTokens }),
        ...(environment === null ? {} : { environmentId: environment.id }),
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
        <h1 className="sr-only">{master?.name ?? "New thread"}</h1>
        <motion.div
          initial={software ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={
            software ? { duration: 0 } : { duration: reducedMotion ? 0.16 : 0.36, ease: easeOut }
          }
          className="my-auto w-full max-w-[50rem] shrink-0"
        >
          {submitError && (
            <div className="mb-2 rounded-control border border-danger/30 bg-danger/10 px-3 py-2 text-label text-danger">
              {submitError}
            </div>
          )}
          <div className="-mt-6 mb-12 flex justify-center">
            <ScuttleLogo className="text-[1.75rem] text-fg" />
          </div>
          <Composer
            ref={composerRef}
            draftKey="home"
            providers={providers}
            placeholder={
              master ? `Message ${master.name}, / for commands, @ for context` : undefined
            }
            modelSelection={master?.modelSelection ?? activeModelSelection}
            onModelSelectionChange={(selection) => {
              if (master) {
                setSubmitError(null);
                void updateAgent(master.id, { modelSelection: selection }).catch(
                  (error: unknown) => {
                    setSubmitError(describeApiError(error, "Could not update model."));
                  },
                );
              } else if (environment !== null) {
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
            project={{
              masterAgent: defaultAgent
                ? {
                    agent: defaultAgent,
                    selected: master !== null,
                    onSelect: () => setOverride("master"),
                  }
                : undefined,
              projects: environmentProjects,
              activeProject,
              onSelectProject: chooseProject,
              onSelectScratch: () => {
                setOverride("project");
                setEnvironmentPick({ kind: "chosen", binding: environment });
                const scratch = scratchProjectOn(projects, environment);
                setScratchChosen(scratch === null);
                if (scratch !== null) selectProject(scratch.id);
              },
              onAddProject: openAddProject,
            }}
            environment={
              master ? undefined : (
                <NewThreadEnvironmentPill
                  value={environment}
                  onValueChange={(binding) => setEnvironmentPick({ kind: "chosen", binding })}
                />
              )
            }
            filesRoot={filesRoot}
          />
        </motion.div>
        <LazyMount when={addProjectOpen} onDismiss={() => setAddProjectOpen(false)}>
          <LazyAddProjectDialog
            onAdded={chooseProject}
            open={addProjectOpen}
            onOpenChange={setAddProjectOpen}
          />
        </LazyMount>
      </section>
    </div>
  );
}
