import { lazy } from "react";

export const LazyAgentProfileDialog = lazy(() =>
  import("@/components/agents/AgentProfileDialog.tsx").then((m) => ({
    default: m.AgentProfileDialog,
  })),
);

export const LazyAgentWorkersModal = lazy(() =>
  import("@/components/agents/AgentWorkersModal.tsx").then((m) => ({
    default: m.AgentWorkersModal,
  })),
);

export const LazyThreadWorkersModal = lazy(() =>
  import("@/components/agents/AgentWorkersModal.tsx").then((m) => ({
    default: m.ThreadWorkersModal,
  })),
);

export const LazyMoveEnvironmentDialog = lazy(() =>
  import("@/components/environment/MoveEnvironmentDialog.tsx").then((m) => ({
    default: m.MoveEnvironmentDialog,
  })),
);

export const LazyConfirmDialog = lazy(() =>
  import("@/components/ui/ConfirmDialog.tsx").then((m) => ({ default: m.ConfirmDialog })),
);

export const LazyCreateAgentDialog = lazy(() =>
  import("./CreateAgentDialog.tsx").then((m) => ({ default: m.CreateAgentDialog })),
);

export const LazyDeleteThreadDialog = lazy(() =>
  import("./DeleteThreadDialog.tsx").then((m) => ({ default: m.DeleteThreadDialog })),
);

export const LazyRenameThreadDialog = lazy(() =>
  import("./RenameThreadDialog.tsx").then((m) => ({ default: m.RenameThreadDialog })),
);

export const LazySearchDialog = lazy(() =>
  import("./SearchDialog.tsx").then((m) => ({ default: m.SearchDialog })),
);

export const LazySnoozeDialog = lazy(() =>
  import("./SnoozeDialog.tsx").then((m) => ({ default: m.SnoozeDialog })),
);

export const LazyAddProjectDialog = lazy(() =>
  import("./AddProjectDialog.tsx").then((m) => ({ default: m.AddProjectDialog })),
);

export const LazySignInDialog = lazy(() =>
  import("@/components/account/SignInDialog.tsx").then((m) => ({ default: m.SignInDialog })),
);

export const LazyCompactAtDialog = lazy(() =>
  import("@/components/home/CompactAtDialog.tsx").then((m) => ({ default: m.CompactAtDialog })),
);

export const LazyComposerEmbedPreviewDialog = lazy(() =>
  import("@/components/home/ComposerEmbedPreviewDialog.tsx").then((m) => ({
    default: m.ComposerEmbedPreviewDialog,
  })),
);
