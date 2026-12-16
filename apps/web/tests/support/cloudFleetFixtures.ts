import type { CloudAgent, CloudThread, CloudTurn } from "@scuttle/contracts";
import { TEST_TIME } from "./workspaceFixtures.ts";

const base = {
  environmentId: "env_sleep",
  environmentName: "Studio Mac",
  cloudProjectId: null,
  projectName: "Scuttle",
  cwd: "/repo",
  modelSelection: { model: "test" },
  runtime: "local",
  bindingVersion: 3,
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
  deletedAt: null,
};

export const cloudAgent: CloudAgent = {
  ...base,
  id: "agent_1",
  name: "Ada",
  primaryThreadId: "primary",
  purpose: "Review changes",
  instructionsMd: "Read the diff first.",
  useGlobalContext: true,
  memories: [],
  issues: [],
  scratchpad: { content: "Review pending", updatedAt: TEST_TIME },
  lastSummary: "Checked the release",
  lastCheckInAt: null,
  checkInIntervalMinutes: null,
  pinned: false,
  needsAttention: false,
  identiconStyle: null,
  modelStack: {},
};

export const cloudThread: CloudThread = {
  ...base,
  id: "thread_1",
  title: "Release checklist",
  branch: "main",
  status: "idle",
  runtimeMode: "auto",
  interactionMode: "default",
  activeSummary: "Two checks left",
  agentId: null,
  pinnedAt: null,
  archivedAt: null,
  unreadAt: null,
  settledAt: null,
  handoffs: [],
};

export const cloudTurn: CloudTurn = {
  threadId: cloudThread.id,
  turnId: "turn_1",
  seq: 1,
  userMessage: "What changed?",
  assistantMessage: "Updated the release notes.",
  finalReport: "Ready for review.",
  status: "completed",
  errorMessage: null,
  modelSelection: base.modelSelection,
  usage: null,
  costUsd: null,
  createdAt: TEST_TIME,
  completedAt: TEST_TIME,
  updatedAt: TEST_TIME,
};
