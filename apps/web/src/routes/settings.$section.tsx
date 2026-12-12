import type { ScuttleSkill } from "@scuttle/contracts";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { ProjectsSection } from "@/components/settings/AgentSections.tsx";
import { CloudSection } from "@/components/settings/CloudSection.tsx";
import { BackendSection } from "@/components/settings/BackendSection.tsx";
import { DevicesSettingsTab } from "@/components/settings/DevicesSettingsTab.tsx";
import { EnvironmentsSection } from "@/components/settings/EnvironmentsSection.tsx";
import { GitSection } from "@/components/settings/GitSection.tsx";
import { McpServersSection } from "@/components/settings/McpServersSection.tsx";
import {
  ModelStackSection,
  type StackScopeKind,
} from "@/components/settings/ModelStackSection.tsx";
import { SettingsHeader } from "@/components/settings/primitives.tsx";
import { ProvidersSection } from "@/components/settings/ProvidersSection.tsx";
import {
  DEFAULT_SECTION,
  parseSectionId,
  resolveSectionId,
  type SectionId,
  sectionById,
} from "@/components/settings/sections.ts";
import { SettingsNavCompact } from "@/components/settings/SettingsNav.tsx";
import { SkillsSection } from "@/components/settings/SkillsSection.tsx";
import { SkillViewerSidebar } from "@/components/settings/SkillViewerSidebar.tsx";
import { PerformanceSection } from "@/components/settings/PerformanceSection.tsx";
import { SchedulesSection } from "@/components/settings/SchedulesSection.tsx";
import { UpdatesSection } from "@/components/settings/UpdatesSection.tsx";
import { LimitsSection } from "@/components/settings/LimitsSection.tsx";
import { UsageSection } from "@/components/settings/UsageSection.tsx";
import { VoiceSection } from "@/components/settings/VoiceSection.tsx";
import {
  AppearanceSection,
  GeneralSection,
  ShortcutsSection,
} from "@/components/settings/WorkspaceSections.tsx";
import { PERFORMANCE_TAB_ENABLED } from "@/lib/featureFlags.ts";
import { parseSettingsSearch } from "@/lib/settingsSearch.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

export const Route = createFileRoute("/settings/$section")({
  validateSearch: parseSettingsSearch,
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
  scope,
  projectId,
  agentId,
  selectedSkillId,
  onSelectSkill,
}: {
  readonly id: SectionId;
  readonly scope: StackScopeKind | undefined;
  readonly projectId: string | undefined;
  readonly agentId: string | undefined;
  readonly selectedSkillId: string | null;
  readonly onSelectSkill: (skill: ScuttleSkill) => void;
}) {
  switch (id) {
    case "general":
      return <GeneralSection />;
    case "appearance":
      return <AppearanceSection />;
    case "usage":
      return <UsageSection />;
    case "limits":
      return <LimitsSection />;
    case "performance":
      return PERFORMANCE_TAB_ENABLED ? <PerformanceSection /> : null;
    case "shortcuts":
      return <ShortcutsSection />;
    case "voice":
      return <VoiceSection />;
    case "providers":
      return <ProvidersSection />;
    case "mcp":
      return <McpServersSection />;
    case "stack":
      return (
        <ModelStackSection
          key={`${scope ?? "global"}-${projectId ?? ""}-${agentId ?? ""}`}
          initialScope={scope}
          initialProjectId={projectId}
          initialAgentId={agentId}
        />
      );
    case "schedules":
      return <SchedulesSection />;
    case "skills":
      return <SkillsSection selectedSkillId={selectedSkillId} onSelectSkill={onSelectSkill} />;
    case "projects":
      return <ProjectsSection />;
    case "git":
      return <GitSection />;
    case "updates":
      return <UpdatesSection />;
    case "backend":
      return <BackendSection />;
    case "cloud":
      return <CloudSection />;
    case "environments":
      return <EnvironmentsSection />;
    case "devices":
      return <DevicesSettingsTab />;
  }
}

function SettingsPage() {
  const { section: rawSection } = Route.useParams();
  const section = parseSectionId(rawSection) ?? DEFAULT_SECTION;
  const { scope, projectId, agentId } = Route.useSearch();
  const entry = sectionById(section);
  const skills = useWorkspaceSelector((s) => s.skills);
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);

  const openSkill =
    section === "skills" && selectedSkillId !== null
      ? (skills.find((s) => s.id === selectedSkillId) ?? null)
      : null;

  const handleSelectSkill = (skill: ScuttleSkill) => {
    setSelectedSkillId((prev) => (prev === skill.id ? null : skill.id));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SettingsNavCompact active={section} />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div key={section} className="scrollbar-none min-h-0 flex-1 overflow-y-auto">
          <div
            className={`mx-auto w-full space-y-6 px-4 pt-8 pb-16 md:pt-10 ${section === "stack" ? "max-w-[48rem]" : "max-w-[40rem]"}`}
          >
            {section !== "stack" && <SettingsHeader title={entry.label} />}
            <SectionBody
              id={section}
              scope={scope}
              projectId={projectId}
              agentId={agentId}
              selectedSkillId={openSkill?.id ?? null}
              onSelectSkill={handleSelectSkill}
            />
          </div>
        </div>
        <SkillViewerSidebar skill={openSkill} onClose={() => setSelectedSkillId(null)} />
      </div>
    </div>
  );
}
