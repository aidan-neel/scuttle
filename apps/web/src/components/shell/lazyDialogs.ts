import { retryableLazy } from "@/lib/retryableLazy.ts";

export const LazyAgentProfileDialog = retryableLazy(() =>
  import("@/components/agents/AgentProfileDialog.tsx").then((m) => m.AgentProfileDialog),
);

export const LazyAgentWorkersModal = retryableLazy(() =>
  import("@/components/agents/AgentWorkersModal.tsx").then((m) => m.AgentWorkersModal),
);

export const LazyThreadWorkersModal = retryableLazy(() =>
  import("@/components/agents/AgentWorkersModal.tsx").then((m) => m.ThreadWorkersModal),
);

export const LazyMoveEnvironmentDialog = retryableLazy(() =>
  import("@/components/environment/MoveEnvironmentDialog.tsx").then((m) => m.MoveEnvironmentDialog),
);

export const LazyConfirmDialog = retryableLazy(() =>
  import("@/components/ui/ConfirmDialog.tsx").then((m) => m.ConfirmDialog),
);

export const LazyCreateAgentDialog = retryableLazy(() =>
  import("./CreateAgentDialog.tsx").then((m) => m.CreateAgentDialog),
);

export const LazyDeleteThreadDialog = retryableLazy(() =>
  import("./DeleteThreadDialog.tsx").then((m) => m.DeleteThreadDialog),
);

export const LazyRenameThreadDialog = retryableLazy(() =>
  import("./RenameThreadDialog.tsx").then((m) => m.RenameThreadDialog),
);

export const LazySearchDialog = retryableLazy(() =>
  import("./SearchDialog.tsx").then((m) => m.SearchDialog),
);

export const LazySnoozeDialog = retryableLazy(() =>
  import("./SnoozeDialog.tsx").then((m) => m.SnoozeDialog),
);

export const LazyAddProjectDialog = retryableLazy(() =>
  import("./AddProjectDialog.tsx").then((m) => m.AddProjectDialog),
);

export const LazySignInDialog = retryableLazy(() =>
  import("@/components/account/SignInDialog.tsx").then((m) => m.SignInDialog),
);

export const LazyCompactAtDialog = retryableLazy(() =>
  import("@/components/home/CompactAtDialog.tsx").then((m) => m.CompactAtDialog),
);

export const LazyComposerEmbedPreviewDialog = retryableLazy(() =>
  import("@/components/home/ComposerEmbedPreviewDialog.tsx").then(
    (m) => m.ComposerEmbedPreviewDialog,
  ),
);
