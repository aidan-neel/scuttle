import type { GitBranchInfo, Thread, ThreadWorktreeStatus, WorktreeInfo } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { act } from "react";
import type {
  MoveToWorktreeInput,
  ThreadLocationControl,
} from "../../src/components/home/useThreadLocationControls.ts";

export const PATH = "/repo/worktrees/feature-abc123";

export const THREAD: Thread = {
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("project-1"),
  projectName: "repo",
  title: "Feature",
  runtime: "worktree",
  branch: "scuttle/feature-abc123",
  worktreePath: PATH,
  cwd: PATH,
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
  },
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-12-04T00:00:00.000Z",
  updatedAt: "2026-12-04T00:00:00.000Z",
};

const { worktreePath: _worktreePath, ...LOCAL_BASE } = THREAD;
export const LOCAL_THREAD: Thread = {
  ...LOCAL_BASE,
  runtime: "local",
  branch: "main",
  cwd: "/repo",
};

export const statusFor = (overrides: Partial<ThreadWorktreeStatus> = {}): ThreadWorktreeStatus => ({
  attached: true,
  path: PATH,
  exists: true,
  branch: THREAD.branch,
  projectRoot: "/repo",
  startFromOriginDefault: true,
  dirty: false,
  ownedByThread: true,
  changedFileCount: 0,
  changedFiles: [],
  cwd: PATH,
  movesAtNextTurn: false,
  restorable: false,
  ...overrides,
});

export const WORKTREES: ReadonlyArray<WorktreeInfo> = [
  { path: "/repo", branch: "main", head: "abc1234def", isMain: true, isBare: false },
  { path: PATH, branch: THREAD.branch, head: "abc1234def", isMain: false, isBare: false },
  {
    path: "/repo/worktrees/old-1a2b",
    branch: "scuttle/old",
    head: "abc1234def",
    isMain: false,
    isBare: false,
    usedBy: ["Fix login", "Polish sidebar"],
  },
  {
    path: "/repo/worktrees/stale-3c4d",
    branch: "scuttle/stale",
    head: "abc1234def",
    isMain: false,
    isBare: false,
    isDirty: true,
  },
];

export const BRANCHES: ReadonlyArray<GitBranchInfo> = [
  "main",
  "fix/composer-unified-checkout-and-branch-picker",
  "scuttle/old",
].map((name) => ({
  name,
  isCurrent: name === "main",
  isDefault: name === "main",
  isWorktree: name === "scuttle/old",
}));

export interface ControlLog {
  readonly branches: string[];
  readonly moves: MoveToWorktreeInput[];
  readonly attached: string[];
  readonly calls: string[];
}

export const makeControl = (
  overrides: Partial<ThreadLocationControl> = {},
): { readonly control: ThreadLocationControl; readonly log: ControlLog } => {
  const log: ControlLog = { branches: [], moves: [], attached: [], calls: [] };
  const control: ThreadLocationControl = {
    thread: THREAD,
    running: false,
    busy: false,
    branches: BRANCHES,
    onBranchChange: (branch) => log.branches.push(branch),
    onWarm: () => {},
    onMoveToWorktree: async (input) => {
      log.moves.push(input);
      return true;
    },
    onRestoreWorktree: async () => {
      log.calls.push("restore");
      return true;
    },
    onAttachWorktree: async (worktree) => {
      log.attached.push(worktree.path);
      return true;
    },
    onSwitchToLocal: async () => {
      log.calls.push("local");
      return true;
    },
    setupFailure: null,
    onDismissSetupFailure: () => {},
    ...overrides,
  };
  return { control, log };
};

export const settle = (ms = 30) =>
  act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

export const press = async (key: string, init: KeyboardEventInit = {}) => {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => target.dispatchEvent(event));
  return event;
};

export const popupNamed = (label: string) => {
  const found = document.querySelector<HTMLElement>(`[aria-label='${label}']`);
  if (found === null) throw new Error(`The "${label}" popover is not open.`);
  return found;
};

export const rowNamed = (popup: HTMLElement, text: string) => {
  const found = [...popup.querySelectorAll<HTMLButtonElement>("button[data-row-main]")].find(
    (button) =>
      button.getAttribute("aria-label")?.startsWith(text) === true ||
      button.textContent?.trim().startsWith(text) === true,
  );
  if (found === undefined) throw new Error(`No "${text}" row in the popover.`);
  return found;
};

export const radioNamed = (popup: HTMLElement, text: string) => {
  const found = [...popup.querySelectorAll<HTMLElement>("[role='radio']")].find((radio) =>
    radio.textContent?.startsWith(text),
  );
  if (found === undefined) throw new Error(`No "${text}" tab in the popover.`);
  return found;
};

export const typeInto = async (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

export const filterOf = (popup: HTMLElement) => {
  const found = popup.querySelector<HTMLInputElement>("input[data-location-filter]");
  if (found === null) throw new Error("The popover has no filter field.");
  return found;
};
