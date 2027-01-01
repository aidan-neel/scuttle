import { preloadableLazy } from "@/components/ui/preloadableLazy.ts";
import type { SectionId } from "./sections.ts";

const loadWorkspaceSections = () => import("./WorkspaceSections.tsx");

export const LazyGeneralSection = preloadableLazy(() =>
  loadWorkspaceSections().then((m) => m.GeneralSection),
);

export const LazyAppearanceSection = preloadableLazy(() =>
  loadWorkspaceSections().then((m) => m.AppearanceSection),
);

export const LazyShortcutsSection = preloadableLazy(() =>
  loadWorkspaceSections().then((m) => m.ShortcutsSection),
);

export const LazyUsageSection = preloadableLazy(() =>
  import("./UsageSection.tsx").then((m) => m.UsageSection),
);

export const LazyLimitsSection = preloadableLazy(() =>
  import("./LimitsSection.tsx").then((m) => m.LimitsSection),
);

export const LazyPerformanceSection = preloadableLazy(() =>
  import("./PerformanceSection.tsx").then((m) => m.PerformanceSection),
);

export const LazyVoiceSection = preloadableLazy(() =>
  import("./VoiceSection.tsx").then((m) => m.VoiceSection),
);

export const LazyProvidersSection = preloadableLazy(() =>
  import("./ProvidersSection.tsx").then((m) => m.ProvidersSection),
);

export const LazySecretsSection = preloadableLazy(() =>
  import("./SecretsSection.tsx").then((m) => m.SecretsSection),
);

export const LazyContextMemorySection = preloadableLazy(() =>
  import("./ContextMemorySection.tsx").then((m) => m.ContextMemorySection),
);

export const LazyMcpServersSection = preloadableLazy(() =>
  import("./McpServersSection.tsx").then((m) => m.McpServersSection),
);

export const LazyModelStackSection = preloadableLazy(() =>
  import("./modelStack/ModelStackSection.tsx").then((m) => m.ModelStackSection),
);

export const LazySchedulesSection = preloadableLazy(() =>
  import("./SchedulesSection.tsx").then((m) => m.SchedulesSection),
);

export const LazySkillsSection = preloadableLazy(() =>
  import("./SkillsSection.tsx").then((m) => m.SkillsSection),
);

export const LazyProjectsSection = preloadableLazy(() =>
  import("./AgentSections.tsx").then((m) => m.ProjectsSection),
);

export const LazyGitSection = preloadableLazy(() =>
  import("./GitSection.tsx").then((m) => m.GitSection),
);

export const LazyReviewsSection = preloadableLazy(() =>
  import("./ReviewsSettingsSection.tsx").then((m) => m.ReviewsSettingsSection),
);

export const LazyUpdatesSection = preloadableLazy(() =>
  import("./UpdatesSection.tsx").then((m) => m.UpdatesSection),
);

export const LazyBackendSection = preloadableLazy(() =>
  import("./BackendSection.tsx").then((m) => m.BackendSection),
);

export const LazyDeveloperSection = preloadableLazy(() =>
  import("./DeveloperSection.tsx").then((m) => m.DeveloperSection),
);

export const LazyCloudSection = preloadableLazy(() =>
  import("./CloudSection.tsx").then((m) => m.CloudSection),
);

export const LazyEnvironmentsSection = preloadableLazy(() =>
  import("./EnvironmentsSection.tsx").then((m) => m.EnvironmentsSection),
);

export const LazyDevicesSettingsTab = preloadableLazy(() =>
  import("./DevicesSettingsTab.tsx").then((m) => m.DevicesSettingsTab),
);

const PRELOADABLE = {
  general: LazyGeneralSection,
  appearance: LazyAppearanceSection,
  usage: LazyUsageSection,
  limits: LazyLimitsSection,
  performance: LazyPerformanceSection,
  shortcuts: LazyShortcutsSection,
  voice: LazyVoiceSection,
  providers: LazyProvidersSection,
  secrets: LazySecretsSection,
  context: LazyContextMemorySection,
  mcp: LazyMcpServersSection,
  stack: LazyModelStackSection,
  schedules: LazySchedulesSection,
  skills: LazySkillsSection,
  projects: LazyProjectsSection,
  git: LazyGitSection,
  reviews: LazyReviewsSection,
  updates: LazyUpdatesSection,
  backend: LazyBackendSection,
  developer: LazyDeveloperSection,
  cloud: LazyCloudSection,
  environments: LazyEnvironmentsSection,
  devices: LazyDevicesSettingsTab,
} satisfies Record<SectionId, { readonly preload: () => Promise<void> }>;

/** Warms the chunk behind a section, so a click opens it without a fallback. */
export const preloadSettingsSection = (section: SectionId): void => {
  void PRELOADABLE[section].preload();
};
