import type { ScuttleSkill } from "@scuttle/contracts";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { Suspense, useState } from "react";
import { SkeletonSuspense } from "skullet/react";
import {
  LazyAppearanceSection,
  LazyBackendSection,
  LazyCloudSection,
  LazyContextMemorySection,
  LazyDeveloperSection,
  LazyDevicesSettingsTab,
  LazyEnvironmentsSection,
  LazyGeneralSection,
  LazyGitSection,
  LazyLimitsSection,
  LazyMcpServersSection,
  LazyModelStackSection,
  LazyPerformanceSection,
  LazyProjectsSection,
  LazyProvidersSection,
  LazyReviewsSection,
  LazySchedulesSection,
  LazySecretsSection,
  LazyShortcutsSection,
  LazySkillsSection,
  LazyUpdatesSection,
  LazyUsageSection,
  LazyVoiceSection,
} from "@/components/settings/lazySections.ts";
import { RefreshLimits } from "@/components/settings/limits/RefreshLimits.tsx";
import { ModelStackSwitch } from "@/components/settings/modelStack/ModelStackSwitch.tsx";
import { SETTINGS_STACK, SettingsHeader } from "@/components/settings/primitives.tsx";
import {
  DEFAULT_SECTION,
  parseSectionId,
  resolveSectionId,
  type SectionId,
  sectionById,
} from "@/components/settings/sections.ts";
import { SettingsNavCompact } from "@/components/settings/SettingsNav.tsx";
import { SkillViewerSidebar } from "@/components/settings/SkillViewerSidebar.tsx";
import { buttonClass } from "@/components/ui/Button.tsx";
import { PERFORMANCE_TAB_ENABLED } from "@/lib/featureFlags.ts";
import { listedSkills } from "@/lib/skillListing.ts";
import type { StackSearch } from "@/lib/stackView.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

export const Route = createFileRoute("/settings/$section")({
  beforeLoad: ({ params }) => {
    if (parseSectionId(params.section) === undefined) {
      throw redirect({
        to: "/settings/$section",
        params: { section: resolveSectionId(params.section) },
        replace: true,
      });
    }
  },
  component: SettingsPage,
});

function SectionBody({
  id,
  selectedSkillId,
  onSelectSkill,
}: {
  readonly id: Exclude<SectionId, "providers">;
  readonly selectedSkillId: string | null;
  readonly onSelectSkill: (skill: ScuttleSkill) => void;
}) {
  switch (id) {
    case "general":
      return <LazyGeneralSection />;
    case "appearance":
      return <LazyAppearanceSection />;
    case "usage":
      return <LazyUsageSection />;
    case "limits":
      return <LazyLimitsSection />;
    case "performance":
      return PERFORMANCE_TAB_ENABLED ? <LazyPerformanceSection /> : null;
    case "shortcuts":
      return <LazyShortcutsSection />;
    case "voice":
      return <LazyVoiceSection />;
    case "mcp":
      return <LazyMcpServersSection />;
    case "stack":
      return <LazyModelStackSection />;
    case "secrets":
      return <LazySecretsSection />;
    case "context":
      return <LazyContextMemorySection />;
    case "schedules":
      return <LazySchedulesSection />;
    case "skills":
      return <LazySkillsSection selectedSkillId={selectedSkillId} onSelectSkill={onSelectSkill} />;
    case "projects":
      return <LazyProjectsSection />;
    case "git":
      return <LazyGitSection />;
    case "reviews":
      return <LazyReviewsSection />;
    case "updates":
      return <LazyUpdatesSection />;
    case "backend":
      return <LazyBackendSection />;
    case "developer":
      return <LazyDeveloperSection />;
    case "cloud":
      return <LazyCloudSection />;
    case "environments":
      return <LazyEnvironmentsSection />;
    case "devices":
      return <LazyDevicesSettingsTab />;
  }
}

function AgentStackLink({ search }: { readonly search: StackSearch }) {
  return (
    <Link tabIndex={0} to="/skills" search={search} className={buttonClass("secondary", "md")}>
      Open Agent stack
    </Link>
  );
}

function SectionAction({ id }: { readonly id: SectionId }) {
  if (id === "limits") return <RefreshLimits />;
  if (id === "stack") return <ModelStackSwitch />;
  if (id === "context") return <AgentStackLink search={{ view: "instructions" }} />;
  if (id === "skills") return <AgentStackLink search={{}} />;
  return null;
}
function SectionSkeleton() {
  return (
    <div aria-hidden className={SETTINGS_STACK}>
      {["first", "second"].map((group) => (
        <div key={group} className="flex flex-col gap-2.5">
          <div skullet-block="" className="h-3.5 w-28 rounded-full" />
          <div skullet-block="" className="h-24 rounded-card" />
        </div>
      ))}
    </div>
  );
}

function SettingsPage() {
  const { section: rawSection } = Route.useParams();
  const section = parseSectionId(rawSection) ?? DEFAULT_SECTION;
  const entry = sectionById(section);
  const catalog = useWorkspaceSelector((s) => s.skills);
  const skillSettings = useWorkspaceSelector((s) => s.skillSettings);
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);

  const openSkill =
    section === "skills" && selectedSkillId !== null
      ? (listedSkills(catalog, skillSettings).find((s) => s.id === selectedSkillId) ?? null)
      : null;

  // Forget a skill that left the list, so its viewer doesn't reopen when the skill comes back.
  if (section === "skills" && selectedSkillId !== null && openSkill === null) {
    setSelectedSkillId(null);
  }

  const handleSelectSkill = (skill: ScuttleSkill) => {
    setSelectedSkillId((prev) => (prev === skill.id ? null : skill.id));
  };

  if (section === "providers") {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <SettingsNavCompact active={section} />
        <div className="relative min-h-0 flex-1">
          <Suspense>
            <LazyProvidersSection />
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SettingsNavCompact active={section} />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div key={section} className="scrollbar-none min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[47rem] flex-col gap-7 px-4 pt-8 pb-16 md:pt-10">
            <SettingsHeader title={entry.label} action={<SectionAction id={section} />} />
            <SkeletonSuspense
              id="settings-section"
              label={`Loading ${entry.label.toLowerCase()} settings`}
              skeleton={<SectionSkeleton />}
            >
              <div className={SETTINGS_STACK}>
                <SectionBody
                  id={section}
                  selectedSkillId={openSkill?.id ?? null}
                  onSelectSkill={handleSelectSkill}
                />
              </div>
            </SkeletonSuspense>
          </div>
        </div>
        <SkillViewerSidebar skill={openSkill} onClose={() => setSelectedSkillId(null)} />
      </div>
    </div>
  );
}
