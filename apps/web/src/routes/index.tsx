import type { GitBranchInfo, InteractionMode, RuntimeMode } from "@scuttle/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { motion, useReducedMotion } from "motion/react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  Composer,
  type ComposerHandle,
  type ComposerSubmitPayload,
} from "@/components/home/Composer.tsx";
import type { ComposerSubmitOutcome } from "@/components/home/ComposerBottomBar.tsx";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { NewThreadEnvironmentPill } from "@/components/home/ComposerEnvironmentPill.tsx";
import { warmFolderListing, warmHomeListing } from "@/components/home/useFolderListings.ts";
import { useNewThreadCheckout } from "@/components/home/NewThreadCheckout.tsx";
import { NewThreadCheckoutPicker } from "@/components/home/NewThreadCheckoutPicker.tsx";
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
  useDitherBackground,
  usePreferences,
  writePreference,
} from "@/components/settings/preferences.ts";
import { COMPOSER_ID } from "@/components/shell/composerIds.ts";
import { LazyAddProjectDialog } from "@/components/shell/lazyDialogs.ts";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { easeOut } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { registerHomeComposer } from "@/lens/homeDraftBridge.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

const LazyHomeBackdrop = lazy(() =>
  import("@/components/backdrop/HomeBackdrop.tsx").then((m) => ({
    default: m.HomeBackdrop,
  })),
);

export const Route = createFileRoute("/")({
  component: HomePage,
});

function HomePage() {
  const navigate = useNavigate();
  const projects = useWorkspaceSelector((s) => s.projects);
  const providers = useWorkspaceSelector((s) => s.providers);
  const selectedProjectId = useWorkspaceSelector((s) => s.selectedProjectId);
  const branchesByProject = useWorkspaceSelector((s) => s.branchesByProject);
  const defaultModelSelection = useWorkspaceSelector((s) => s.defaultModelSelection);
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
  const environmentProjects = projectsOn(projects, environment);
  const target = resolveNewThreadTarget({
    projects: environmentProjects,
    selectedProjectId,
    scratchChosen,
  });
  const activeProject = target.kind === "project" ? target.project : null;
  const checkout = useNewThreadCheckout(activeProject);

  const filesRoot = target.project?.path;

  useEffect(() => {
    const warm = () => {
      warmHomeListing(listDirectory);
      if (filesRoot !== undefined) warmFolderListing(listDirectory, filesRoot);
    };
    if (typeof requestIdleCallback !== "function") {
      const timer = setTimeout(warm, 1_500);
      return () => clearTimeout(timer);
    }
    const handle = requestIdleCallback(warm, { timeout: 4_000 });
    return () => cancelIdleCallback(handle);
  }, [listDirectory, filesRoot]);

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
      const detail = await createThread({
        projectId: project.id,
        prompt: payload.prompt,
        ...(activeProject === null
          ? { runtime: "local", branch: project.defaultBranch }
          : checkout.fields(effectiveBranch)),
        modelSelection: payload.modelSelection,
        runtimeMode,
        interactionMode,
        ...(environment === null ? {} : { environmentId: environment.id }),
        ...(payload.attachments.length > 0 ? { attachments: [...payload.attachments] } : {}),
        ...(payload.promptChips.length > 0 ? { promptChips: [...payload.promptChips] } : {}),
      });
      await navigate({ to: "/threads/$threadId", params: { threadId: detail.thread.id } });
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Failed to start thread.");
      return { kind: "failed" };
    }
  };

  const software = isSoftwareRenderer();
  const reducedMotion = useReducedMotion() === true;

  return (
    <div className="group/home relative flex min-h-0 flex-1 flex-col">
      {ditherBackground && !software && (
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
            modelSelection={defaultModelSelection}
            onModelSelectionChange={setDefaultModelSelection}
            onSubmit={handleSubmit}
            interactionMode={interactionMode}
            onInteractionModeChange={setInteractionMode}
            runtimeMode={runtimeMode}
            onRuntimeModeChange={setRuntimeMode}
            project={{
              projects: environmentProjects,
              activeProject,
              onSelectProject: (project) => {
                setScratchChosen(false);
                selectProject(project.id);
              },
              onSelectScratch: () => {
                const scratch = scratchProjectOn(projects, environment);
                setScratchChosen(scratch === null);
                if (scratch !== null) selectProject(scratch.id);
              },
              onAddProject: openAddProject,
            }}
            environment={
              <NewThreadEnvironmentPill
                value={environment}
                onValueChange={(binding) => setEnvironmentPick({ kind: "chosen", binding })}
              />
            }
            status={
              activeProject === null
                ? undefined
                : {
                    runtime: checkout.fields(effectiveBranch).runtime,
                    ...(activeProject.isGitRepo ? {} : { gitRepo: false }),
                    locationSlot: (
                      <NewThreadCheckoutPicker
                        checkout={checkout}
                        branches={branches}
                        branch={effectiveBranch}
                        onBranchChange={setBranch}
                        projectId={activeProject.id}
                        projectPath={activeProject.path}
                        onWarmBranches={() => void loadBranches(activeProject.id).catch(() => {})}
                      />
                    ),
                  }
            }
            filesRoot={filesRoot}
          />
        </motion.div>
        <LazyMount when={addProjectOpen} onDismiss={() => setAddProjectOpen(false)}>
          <LazyAddProjectDialog open={addProjectOpen} onOpenChange={setAddProjectOpen} />
        </LazyMount>
      </section>
    </div>
  );
}
