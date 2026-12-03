import { Combobox } from "@base-ui/react/combobox";
import { Check as CheckIcon, Search as SearchIcon } from "@mynaui/icons-react";
import type { AgentIssue } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { Icon } from "@/components/ui/Icon.tsx";

interface IssueRelatedPickerProps {
  readonly issue: AgentIssue;
  readonly allIssues: ReadonlyArray<AgentIssue>;
  readonly onChange: (relatedIssueId: AgentIssue["id"]) => void;
  readonly triggerClassName: string;
  readonly children: ReactNode;
}

export function IssueRelatedPicker({
  issue,
  allIssues,
  onChange,
  triggerClassName,
  children,
}: IssueRelatedPickerProps) {
  const candidates = allIssues.filter((candidate) => candidate.id !== issue.id);
  const byId = new Map(candidates.map((candidate) => [candidate.id as string, candidate]));
  const labelOf = (id: string) => {
    const candidate = byId.get(id);
    return candidate ? `${candidate.key} ${candidate.title}` : id;
  };

  return (
    <Combobox.Root
      items={candidates.map((candidate) => candidate.id as string)}
      value={issue.relatedIssueId ?? null}
      itemToStringLabel={labelOf}
      onValueChange={(next: string | null) => {
        const picked = next === null ? undefined : byId.get(next);
        if (picked && picked.id !== issue.relatedIssueId) onChange(picked.id);
      }}
    >
      <Combobox.Trigger aria-label="Choose a related issue" className={triggerClassName}>
        {children}
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner
          side="bottom"
          align="start"
          sideOffset={4}
          className="z-50 outline-none"
        >
          <Combobox.Popup
            aria-label="Related issue"
            className="flex max-h-[min(20rem,var(--available-height))] w-[min(22rem,var(--available-width))] origin-(--transform-origin) flex-col rounded-card bg-menu shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:-translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0"
          >
            <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-edge px-2.5 text-fg-muted">
              <Icon icon={SearchIcon} className="size-[0.9375rem]" />
              <Combobox.Input
                placeholder={`Search ${candidates.length} issues`}
                className="h-full min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-muted"
              />
            </div>
            <Combobox.Empty>
              <div className="px-2.5 py-2.5 text-label text-fg-muted">No matching issues</div>
            </Combobox.Empty>
            <Combobox.List className="min-h-0 flex-1 scroll-py-1 overflow-y-auto overscroll-contain p-1 empty:hidden">
              {(id: string) => {
                const candidate = byId.get(id);
                if (!candidate) return null;
                return (
                  <Combobox.Item
                    key={id}
                    value={id}
                    className="flex h-7 cursor-pointer items-center gap-2 rounded-chip px-2 text-fg-secondary outline-none select-none data-highlighted:bg-(--wash) data-highlighted:text-fg data-selected:text-fg"
                  >
                    <span className="shrink-0 font-mono text-meta text-fg-muted">
                      {candidate.key}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-label">{candidate.title}</span>
                    <span className="flex size-3.5 shrink-0">
                      <Combobox.ItemIndicator className="flex text-fg">
                        <Icon icon={CheckIcon} className="size-[0.9375rem]" />
                      </Combobox.ItemIndicator>
                    </span>
                  </Combobox.Item>
                );
              }}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
