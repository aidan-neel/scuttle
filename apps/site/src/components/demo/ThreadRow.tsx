import { Check, GitBranch, Monitor, QuestionCircle } from "@mynaui/icons-react";
import { BrandLogo } from "@web/components/ui/BrandLogo.tsx";
import { DotSpinner } from "@web/components/ui/DotSpinner.tsx";
import { Icon } from "@web/components/ui/Icon.tsx";

import { ProjectIdenticon } from "@/components/demo/parts";
import type { Provider, SeedStatus } from "@/lib/demo/content";
import { Swap } from "@/lib/stageshow/motion/Swap";

const TITLE_TONE: Record<SeedStatus["kind"], string> = {
  idle: "text-fg-secondary",
  "needs-input": "font-medium text-fg",
  running: "text-fg",
};

const StatusLabel = ({ status }: { readonly status: SeedStatus }) => {
  switch (status.kind) {
    case "needs-input":
      return (
        <span className="flex h-5 items-center gap-1 rounded-full bg-input/12 pr-2 pl-1.5 text-meta font-medium text-input">
          <Icon icon={QuestionCircle} className="size-[0.8125rem]" />
          Needs input
        </span>
      );
    case "running":
      return (
        <span className="flex items-center gap-1.5 text-label text-fg-muted">
          <DotSpinner variant="working" label="Working" className="text-input" />
          Running
        </span>
      );
    case "idle":
      return <span className="text-meta text-fg-muted tabular-nums">{status.age}</span>;
  }
};

interface ThreadRowProps {
  readonly title: string;
  readonly project: string;
  readonly provider: Provider;
  readonly local: boolean;
  readonly status: SeedStatus;
  readonly selected?: boolean;
  readonly settleTarget?: string;
}

export const ThreadRow = ({
  title,
  project,
  provider,
  local,
  status,
  selected = false,
  settleTarget,
}: ThreadRowProps) => (
  <div
    data-target={settleTarget ? "thread-row" : undefined}
    className={`group/row relative box-border flex h-14 flex-col justify-center gap-[0.3125rem] rounded-row px-2 ${
      selected ? "bg-fg/7" : ""
    }`}
  >
    <span className="relative flex h-5 items-center gap-2">
      <span className={`min-w-0 flex-1 truncate text-body ${TITLE_TONE[status.kind]}`}>
        {title}
      </span>
      <span className="shrink-0 transition-opacity duration-150 ease-out group-data-hover/row:opacity-0">
        <Swap id={status.kind}>
          <StatusLabel status={status} />
        </Swap>
      </span>
    </span>
    <span className="relative flex h-4 items-center gap-1.5">
      <ProjectIdenticon name={project} size="sm" />
      <span className="min-w-0 flex-1 truncate text-label text-fg-muted">{project}</span>
      <BrandLogo brand={provider} className="size-[0.8125rem]" />
      <Icon icon={local ? Monitor : GitBranch} className="size-[0.9375rem] text-fg-muted" />
    </span>
    {settleTarget ? (
      <span
        data-target={settleTarget}
        data-cursor="hand"
        className="demo-press absolute top-2 right-2 grid size-[1.375rem] scale-90 place-items-center rounded-chip text-fg opacity-0 shadow-(--shadow-raised) transition-[opacity,scale] duration-150 ease-out-quint [background:linear-gradient(180deg,var(--fill-raised-top),var(--fill-raised-bottom))] group-data-hover/row:scale-100 group-data-hover/row:opacity-100"
      >
        <Icon icon={Check} className="size-[0.9375rem]" />
      </span>
    ) : null}
  </div>
);
