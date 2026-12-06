import type { GitBranchInfo, InteractionMode, RuntimeMode } from "@scuttle/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { motion, useReducedMotion } from "motion/react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Composer, type ComposerSubmitPayload } from "@/components/home/Composer.tsx";
import type { ComposerSubmitOutcome } from "@/components/home/ComposerBottomBar.tsx";
import { BACKDROP_EDGE_FEATHER, BACKDROP_TOP_FEATHER } from "@/components/backdrop/blend.ts";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import {
  NewThreadCheckoutControls,
  useNewThreadCheckout,
} from "@/components/home/NewThreadCheckout.tsx";
import { useDitherBackground } from "@/components/settings/preferences.ts";
import { AddProjectDialog } from "@/components/shell/AddProjectDialog.tsx";
import { easeOut } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

const LazyGlyphBackdrop = lazy(() =>
  import("@/components/backdrop/GlyphBackdrop.tsx").then((m) => ({
    default: m.GlyphBackdrop,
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
  const { selectProject, loadBranches, setDefaultModelSelection, createThread } =
    useWorkspaceActions();

  const ditherBackground = useDitherBackground();
  const [interactionMode, setInteractionMode] = useState<InteractionMode>("default");
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>("auto");
  const [branch, setBranch] = useState<string>("main");
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [addProjectMounted, setAddProjectMounted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const openAddProject = () => {
    setAddProjectMounted(true);
    setAddProjectOpen(true);
  };

  const activeProject = projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;
  const checkout = useNewThreadCheckout(activeProject);

  useEffect(() => {
    if (!activeProject) return;
    if (!activeProject.isGitRepo) {
      setBranch(activeProject.defaultBranch);
      return;
    }
    let cancelled = false;
    void loadBranches(activeProject.id, { force: true })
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
    if (!activeProject) {
      openAddProject();
      return { kind: "failed" };
    }
    setSubmitError(null);
    try {
      const detail = await createThread({
        projectId: activeProject.id,
        prompt: payload.prompt,
        ...checkout.fields(effectiveBranch),
        modelSelection: payload.modelSelection,
        runtimeMode,
        interactionMode,
        ...(payload.attachments.length > 0 ? { attachments: [...payload.attachments] } : {}),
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
          style={{ maskImage: BACKDROP_TOP_FEATHER }}
          className="pointer-events-none absolute inset-x-0 -top-[var(--workspace-tab-bar-height,0px)] bottom-0 -z-10 overflow-hidden"
        >
          <div
            style={{ maskImage: BACKDROP_EDGE_FEATHER }}
            className="absolute inset-0 opacity-90 transition-opacity duration-300 ease-out group-has-[form:focus-within]/home:opacity-100"
          >
            <Suspense fallback={null}>
              <LazyGlyphBackdrop className="absolute inset-y-0 left-1/2 w-screen -translate-x-1/2" />
            </Suspense>
          </div>
        </motion.div>
      )}
      <section className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 py-12">
        <h1 className="sr-only">New thread</h1>
        <motion.div
          initial={software ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={
            software ? { duration: 0 } : { duration: reducedMotion ? 0.16 : 0.36, ease: easeOut }
          }
          className="my-auto w-full max-w-composer shrink-0"
        >
          {submitError && (
            <div className="mb-2 rounded-control border border-danger/30 bg-danger/10 px-3 py-2 text-label text-danger">
              {submitError}
            </div>
          )}
          <div className="-mt-6 mb-12 flex justify-center">
            <ScuttleLogo animated className="text-[1.75rem] text-fg" />
          </div>
          <Composer
            draftKey="home"
            providers={providers}
            modelSelection={defaultModelSelection}
            onModelSelectionChange={setDefaultModelSelection}
            disabled={!activeProject}
            onSubmit={handleSubmit}
            interactionMode={interactionMode}
            onInteractionModeChange={setInteractionMode}
            runtimeMode={runtimeMode}
            onRuntimeModeChange={setRuntimeMode}
            project={{
              projects,
              activeProject,
              onSelectProject: (project) => selectProject(project.id),
              onAddProject: openAddProject,
            }}
            status={{
              runtime: checkout.fields(effectiveBranch).runtime,
              ...(activeProject?.isGitRepo === false ? { gitRepo: false } : {}),
              locationSlot: activeProject ? (
                <NewThreadCheckoutControls
                  checkout={checkout}
                  branches={branches}
                  branch={effectiveBranch}
                  onBranchChange={setBranch}
                />
              ) : undefined,
            }}
            filesRoot={activeProject?.path}
          />
        </motion.div>
        {(addProjectMounted || addProjectOpen) && (
          <AddProjectDialog open={addProjectOpen} onOpenChange={setAddProjectOpen} />
        )}
      </section>
    </div>
  );
}
