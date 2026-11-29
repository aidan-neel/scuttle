import { CheckCircleSolid, GitBranch, GitPullRequest } from "@mynaui/icons-react";
import { DotSpinner } from "@web/components/ui/DotSpinner.tsx";
import { Icon } from "@web/components/ui/Icon.tsx";

import { CHECKS, PR } from "@/lib/demo/content";
import { Roll } from "@/lib/stageshow/motion/Roll";
import { Swap } from "@/lib/stageshow/motion/Swap";

const FILES = [
  { added: 48, path: "src/services/syncRateLimit.ts", removed: 0 },
  { added: 64, path: "tests/services/syncRateLimit.test.ts", removed: 0 },
  { added: 6, path: "src/httpRoutes.ts", removed: 2 },
] as const;

const CheckRow = ({
  name,
  time,
  done,
}: {
  readonly name: string;
  readonly time: string;
  readonly done: boolean;
}) => (
  <div className="flex h-8 items-center gap-2 rounded-chip px-2">
    <span className="grid size-[0.9375rem] shrink-0 place-items-center">
      <Swap id={done ? "done" : "running"}>
        {done ? (
          <Icon icon={CheckCircleSolid} className="size-[0.9375rem] text-success" />
        ) : (
          <DotSpinner variant="working" label="Running" className="text-input" />
        )}
      </Swap>
    </span>
    <span className="min-w-0 flex-1 truncate font-mono text-label text-fg-secondary">{name}</span>
    <span className={`text-meta tabular-nums ${done ? "text-fg-muted" : "text-input"}`}>
      <Roll align="end">{done ? time : "running"}</Roll>
    </span>
  </div>
);

export const SidePane = ({ passed }: { readonly passed: boolean }) => (
  <div className="flex h-full w-full flex-col">
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
      <Icon icon={GitPullRequest} className="size-[0.9375rem] text-success" />
      <span className="text-label font-medium text-fg">PR #{PR.number}</span>
      <span className="rounded-full bg-success/12 px-1.5 text-meta leading-5 font-medium text-success">
        Open
      </span>
    </div>
    <div className="space-y-1 px-3 pt-3">
      <div className="truncate text-body font-medium text-fg">{PR.title}</div>
      <div className="flex items-center gap-1.5 text-meta text-fg-muted">
        <Icon icon={GitBranch} className="size-[0.8125rem]" />
        <span className="truncate font-mono">{PR.branch}</span>
      </div>
    </div>
    <div className="px-1.5 pt-4">
      <div className="flex items-center px-1.5 pb-1 text-meta font-medium text-fg-muted">
        <span className="flex-1">Checks</span>
        <span
          className={`tabular-nums transition-colors duration-200 ${passed ? "text-success" : ""}`}
        >
          <Roll align="end">{passed ? "3 of 3 passed" : "2 of 3 passed"}</Roll>
        </span>
      </div>
      {CHECKS.map((check, index) => (
        <CheckRow
          key={check.name}
          name={check.name}
          time={check.time}
          done={index < CHECKS.length - 1 || passed}
        />
      ))}
    </div>
    <div className="px-1.5 pt-4">
      <div className="px-1.5 pb-1 text-meta font-medium text-fg-muted">Files changed</div>
      {FILES.map((file) => (
        <div key={file.path} className="flex h-7 items-center gap-2 px-2">
          <span className="min-w-0 flex-1 truncate font-mono text-meta text-fg-secondary">
            {file.path}
          </span>
          <span className="font-mono text-meta text-success tabular-nums">+{file.added}</span>
          <span className="w-5 font-mono text-meta text-fg-faint tabular-nums">
            −{file.removed}
          </span>
        </div>
      ))}
    </div>
  </div>
);
