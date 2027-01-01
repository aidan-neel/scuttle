import { preloadableLazy } from "@/components/ui/preloadableLazy.ts";

export const LazyAgentProfileDialog = preloadableLazy(() =>
  import("@/components/agents/AgentProfileDialog.tsx").then((m) => m.AgentProfileDialog),
);

export const LazyPromoteThreadDialog = preloadableLazy(() =>
  import("@/components/agents/PromoteThreadDialog.tsx").then((m) => m.PromoteThreadDialog),
);

export const LazyAgentViewDialog = preloadableLazy(() =>
  import("./AgentViewDialog.tsx").then((m) => m.AgentViewDialog),
);

export const LazyAgentWorkersModal = preloadableLazy(() =>
  import("@/components/agents/AgentWorkersModal.tsx").then((m) => m.AgentWorkersModal),
);

export const LazyThreadWorkersModal = preloadableLazy(() =>
  import("@/components/agents/AgentWorkersModal.tsx").then((m) => m.ThreadWorkersModal),
);

export const LazyMoveEnvironmentDialog = preloadableLazy(() =>
  import("@/components/environment/MoveEnvironmentDialog.tsx").then((m) => m.MoveEnvironmentDialog),
);

export const LazyConfirmDialog = preloadableLazy(() =>
  import("@/components/ui/ConfirmDialog.tsx").then((m) => m.ConfirmDialog),
);

export const LazyCaptainSettings = preloadableLazy(() =>
  import("@/components/captains/integration/LiveCaptainSettings.tsx").then(
    (m) => m.LiveCaptainSettings,
  ),
);

export const LazyCreateAgentDialog = preloadableLazy(() =>
  import("./CreateAgentDialog.tsx").then((m) => m.CreateAgentDialog),
);

export const LazyDeleteThreadDialog = preloadableLazy(() =>
  import("./DeleteThreadDialog.tsx").then((m) => m.DeleteThreadDialog),
);

export const LazyRenameThreadDialog = preloadableLazy(() =>
  import("./RenameThreadDialog.tsx").then((m) => m.RenameThreadDialog),
);

export const LazySearchDialog = preloadableLazy(() =>
  import("./SearchDialog.tsx").then((m) => m.SearchDialog),
);

export const LazySnoozeDialog = preloadableLazy(() =>
  import("./SnoozeDialog.tsx").then((m) => m.SnoozeDialog),
);

export const LazyAddProjectDialog = preloadableLazy(() =>
  import("./AddProjectDialog.tsx").then((m) => m.AddProjectDialog),
);

export const LazySignInDialog = preloadableLazy(() =>
  import("@/components/account/SignInDialog.tsx").then((m) => m.SignInDialog),
);

export const LazyCompactAtDialog = preloadableLazy(() =>
  import("@/components/home/CompactAtDialog.tsx").then((m) => m.CompactAtDialog),
);

export const LazyComposerEmbedPreviewDialog = preloadableLazy(() =>
  import("@/components/home/ComposerEmbedPreviewDialog.tsx").then(
    (m) => m.ComposerEmbedPreviewDialog,
  ),
);
