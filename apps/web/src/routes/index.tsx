import { Plus as PlusIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import {
  type Agent,
  contextWindowFor,
  type GitBranchInfo,
  type InteractionMode,
  type Project,
} from "@scuttle/contracts";
import { createFileRoute, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import {
  Composer,
  type ComposerHandle,
  type ComposerSubmitPayload,
} from "@/components/home/Composer.tsx";
import type { ComposerSubmitOutcome } from "@/components/home/ComposerBottomBar.tsx";
import { NewThreadEnvironmentPill } from "@/components/home/ComposerEnvironmentPill.tsx";
import { HomeHero } from "@/components/home/HomeHero.tsx";
import { InboxSourcesProvider } from "@/components/inbox/InboxSourcesProvider.tsx";
import { NeedsYouInbox } from "@/components/inbox/NeedsYouInbox.tsx";
import { useNewThreadCheckout } from "@/components/home/NewThreadCheckout.tsx";
import {
  type EnvironmentPick,
  FOLLOW_PROJECT,
  AUTO_TARGET,
  type HomeTargetChoice,
  newThreadEnvironment,
  projectsOn,
  orderedOrchestrators,
  resolveHomeOrchestrator,
  resolveNewThreadTarget,
  scratchProjectOn,
} from "@/components/home/newThreadTarget.ts";
import { useComposerFocusRetention } from "@/components/home/useComposerFocusRetention.ts";
import { warmHomeListing } from "@/components/home/useFolderListings.ts";
import { useWarmListings } from "@/components/home/useWarmListings.ts";
import { readCompactAtOverride, usePreferences } from "@/components/settings/preferences.ts";
import { COMPOSER_ID } from "@/components/shell/composerIds.ts";
import { useOpenCreateAgent } from "@/components/shell/openCreateAgent.ts";
import { LazyAddProjectDialog } from "@/components/shell/lazyDialogs.ts";
import { markNewThreadArrival, offerComposerHandoff } from "@/components/thread/composerHandoff.ts";
import {
  buildPendingThreadDetail,
  clearPendingThread,
  failPendingThread,
  startPendingThread,
} from "@/components/thread/pendingThread.ts";
import { returnFocusToComposer } from "@/components/thread/approvalFocus.ts";
import { COMPOSER_SURFACE } from "@/components/thread/threadArrival.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { registerHomeComposer } from "@/lens/homeDraftBridge.ts";
import { useHiddenAgentIds } from "@/lib/hiddenAgents.ts";
import { easeOut, spring } from "@/lib/motion.ts";
import { useRenderMode } from "@/lib/renderMode.ts";
import { useEnvironmentProviders } from "@/lib/useEnvironmentProviders.ts";
import { useUnifiedAgents } from "@/lib/useFleetThreads.ts";
import { useActiveWorkspace, useWorkspaceSelector, WorkspaceBoundary } from "@/lib/workspace.tsx";
import { agentLocation, threadDestination } from "@/lib/workspaceScope.ts";

export const Route = createFileRoute("/")({ component: HomePage });

export function HomePage() {
  const navigate = useNavigate();
  const router = useRouter();
  const isExplicitNewThread = useRouterState({
    select: (s) => s.location.state.newThread === true,
  });
  const [choice, setChoice] = useState<HomeTargetChoice>(AUTO_TARGET);
  // Re-selecting Home or New thread can reuse the same history key.
  useEffect(
    () =>
      router.subscribe("onBeforeNavigate", ({ toLocation }) => {
        if (toLocation.pathname === "/") setChoice(AUTO_TARGET);
      }),
    [router],
  );
  const fleetAgents = useUnifiedAgents();
  const openCreateAgent = useOpenCreateAgent();
  const orchestrators = orderedOrchestrators(fleetAgents.rows);
  const hiddenIds = useHiddenAgentIds();
  const orchestratorRow = resolveHomeOrchestrator(
    orchestrators,
    isExplicitNewThread,
    choice,
    hiddenIds,
  );
  const orchestrator = orchestratorRow?.agent ?? null;
  const remote = orchestratorRow?.location === "remote" ? orchestratorRow.controller : null;
  const localWorkspace = useActiveWorkspace();
  const localActions = localWorkspace.actions;
  const { updateAgent, updateThread, sendTurn } = remote?.actions ?? localActions;
  const projects = useWorkspaceSelector((s) => s.projects);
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
  } = localActions;

  const [interactionMode, setInteractionMode] = useState<InteractionMode>("default");
  const runtimeMode = usePreferences().newThreadRuntimeMode;
  const [branch, setBranch] = useState<string>("main");
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [scratchChosen, setScratchChosen] = useState(false);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [environmentPick, setEnvironmentPick] = useState<EnvironmentPick>(FOLLOW_PROJECT);
  const canvasRef = useRef<HTMLElement | null>(null);
  const composerRef = useRef<ComposerHandle | null>(null);
  useComposerFocusRetention(COMPOSER_ID, canvasRef);

  useEffect(() => {
    const handle = composerRef.current;
    if (handle === null) return;
    return registerHomeComposer(handle);
  }, []);

  useEffect(() => {
    void router
      .preloadRoute({ to: "/threads/$threadId", params: { threadId: "new" } })
      .catch(() => undefined);
  }, [router]);

  const chooseProject = (project: Project) => {
    setChoice({ kind: "project" });
    setEnvironmentPick(FOLLOW_PROJECT);
    setScratchChosen(false);
    selectProject(project.id);
  };

  const selectLead = (agent: Agent) => {
    setSelectedLeadId(agent.id);
    setChoice(
      agent.kind === "orchestrator" ? { kind: "agent", agentId: agent.id } : { kind: "project" },
    );
  };

  const openAddProject = () => {
    warmHomeListing(listDirectory);
    setAddProjectOpen(true);
  };

  const environment = orchestrator
    ? null
    : newThreadEnvironment(environmentPick, projects, selectedProjectId);
  const { providers, defaultModelSelection } = useEnvironmentProviders(
    (orchestratorRow === null ? environment : orchestratorRow.environment)?.id ?? null,
  );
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
  const activeProject = !orchestrator && target.kind === "project" ? target.project : null;
  const checkout = useNewThreadCheckout(activeProject);

  const filesRoot = orchestrator?.projectPath ?? target.project?.path;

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
    setLeaving(true);
    try {
      const turn = {
        prompt: payload.prompt,
        modelSelection: payload.modelSelection,
        ...(payload.attachments.length > 0 ? { attachments: [...payload.attachments] } : {}),
        ...(payload.promptChips.length > 0 ? { promptChips: [...payload.promptChips] } : {}),
      };
      if (orchestrator) {
        const primaryThread = orchestratorRow?.controller?.store
          .getState()
          .threads.find((thread) => thread.id === orchestrator.primaryThreadId);
        if (
          primaryThread?.interactionMode !== interactionMode ||
          primaryThread.runtimeMode !== runtimeMode
        ) {
          await updateThread(orchestrator.primaryThreadId, { interactionMode, runtimeMode });
        }
        await sendTurn(orchestrator.primaryThreadId, turn);
        await navigate(agentLocation(orchestrator.id));
        return;
      }

      const checkoutFields =
        activeProject === null
          ? { runtime: "local" as const, branch: target.project?.defaultBranch ?? "main" }
          : checkout.fields(effectiveBranch);
      const pendingDetail = buildPendingThreadDetail({
        prompt: payload.prompt,
        promptChips: payload.promptChips,
        modelSelection: payload.modelSelection,
        project: activeProject ?? target.project,
        runtime: checkoutFields.runtime,
        branch: checkoutFields.branch,
        runtimeMode,
        interactionMode,
      });
      const pendingId = startPendingThread(pendingDetail);
      const surface = canvasRef.current?.querySelector(COMPOSER_SURFACE);
      if (surface) offerComposerHandoff(pendingId, surface.getBoundingClientRect());
      const navigated = navigate({ to: "/threads/$threadId", params: { threadId: pendingId } });

      const compactAtTokens = readCompactAtOverride(contextWindowFor(payload.modelSelection.model));
      void (async () => {
        try {
          const project = target.project ?? (await ensureScratchProject(environment?.id ?? null));
          if (activeProject === null) selectProject(project.id);
          const detail = await createThread({
            projectId: project.id,
            ...turn,
            ...(activeProject === null
              ? { runtime: "local", branch: project.defaultBranch }
              : checkoutFields),
            runtimeMode,
            interactionMode,
            ...(compactAtTokens === null ? {} : { compactAtTokens }),
            ...(environment === null ? {} : { environmentId: environment.id }),
          });
          await navigated;
          const destination = threadDestination(detail.thread);
          markNewThreadArrival(destination.params.threadId);
          const stillOnPending = router.state.location.pathname === `/threads/${pendingId}`;
          if (stillOnPending) await navigate({ ...destination, replace: true });
          clearPendingThread(pendingId);
        } catch (error) {
          await navigated;
          failPendingThread(
            pendingId,
            error instanceof Error ? error.message : "Failed to start thread.",
          );
        }
      })();
    } catch (error) {
      setLeaving(false);
      setSubmitError(error instanceof Error ? error.message : "Failed to start thread.");
      return { kind: "failed" };
    }
  };

  const renderMode = useRenderMode();
  const software = renderMode === "software";
  const reducedMotion = useReducedMotion() === true;
  const leavingFade = {
    inert: leaving,
    initial: false,
    animate: { opacity: leaving ? 0 : 1, y: leaving && !reducedMotion && !software ? -8 : 0 },
    transition: software ? { duration: 0 } : spring.snappy,
  };
  const shownAgents = agents.filter((a) => !hiddenIds.has(a.id));
  const leadAgent =
    orchestrator ??
    (selectedLeadId !== null ? agents.find((a) => a.id === selectedLeadId) : undefined) ??
    shownAgents.find((a) => activeProject !== null && a.projectId === activeProject.id) ??
    shownAgents[0];
  const homePlaceholder =
    leadAgent !== undefined
      ? `Ask ${leadAgent.name} to build, fix or investigate`
      : "Ask anything, / for commands, @ for context";

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* The top offset never depends on what loads below, so the composer can't move under a click. */}
      <section
        ref={canvasRef}
        className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 pt-[max(3rem,18dvh)] pb-12 [scrollbar-gutter:stable_both-edges]"
      >
        <motion.div
          data-home-hero=""
          initial={software ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={
            software ? { duration: 0 } : { duration: reducedMotion ? 0.16 : 0.36, ease: easeOut }
          }
          className="w-full max-w-home shrink-0"
        >
          {submitError && (
            <div className="mb-3 rounded-card bg-danger/12 px-3.5 py-2.5 text-label text-danger">
              {submitError}
            </div>
          )}
          <motion.div {...leavingFade}>
            <HomeHero leadAgent={leadAgent} agents={agents} onSelectLead={selectLead} />
          </motion.div>
          <WorkspaceBoundary controller={remote ?? localWorkspace}>
            <Composer
              ref={composerRef}
              layout="tall"
              draftKey="home"
              placeholder={homePlaceholder}
              providers={providers}
              modelSelection={orchestrator?.modelSelection ?? activeModelSelection}
              onModelSelectionChange={(selection) => {
                if (orchestrator) {
                  setSubmitError(null);
                  void updateAgent(orchestrator.id, { modelSelection: selection }).catch(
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
              project={{
                orchestrators: {
                  rows: orchestrators,
                  selected: orchestrator,
                  onSelect: (agent) => setChoice({ kind: "agent", agentId: agent.id }),
                },
                projects: environmentProjects,
                activeProject,
                checkout,
                onSelectProject: chooseProject,
                onSelectScratch: () => {
                  setChoice({ kind: "project" });
                  setEnvironmentPick({ kind: "chosen", binding: environment });
                  const scratch = scratchProjectOn(projects, environment);
                  setScratchChosen(scratch === null);
                  if (scratch !== null) selectProject(scratch.id);
                },
                onAddProject: openAddProject,
              }}
              environment={
                orchestrator ? undefined : (
                  <NewThreadEnvironmentPill
                    value={environment}
                    onValueChange={(binding) => setEnvironmentPick({ kind: "chosen", binding })}
                  />
                )
              }
              filesRoot={filesRoot}
            />
          </WorkspaceBoundary>
          <motion.div {...leavingFade}>
            {!fleetAgents.loading && fleetAgents.rows.length === 0 && (
              <div className="mt-4 flex justify-center">
                <Button variant="ghost" onClick={openCreateAgent}>
                  <Icon icon={PlusIcon} />
                  Create an agent
                </Button>
              </div>
            )}
            <InboxSourcesProvider>
              <NeedsYouInbox onEmptied={() => returnFocusToComposer(COMPOSER_ID)} />
            </InboxSourcesProvider>
          </motion.div>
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
