export * from "./agentMessage.ts";
import * as Schema from "effect/Schema";
import { WorkspaceChangedEvent } from "./live.ts";
import * as Rpc from "./rpc.ts";

export * from "./agent.ts";
export * from "./agentIssue.ts";
export * from "./astack.ts";
export * from "./review.ts";
export * from "./reviewGroups.ts";
export * from "./botsMcp.ts";
export * from "./contextScan.ts";
export * from "./design.ts";
export * from "./device.ts";
export * from "./devServer.ts";
export * from "./environment.ts";
export * from "./environmentMove.ts";
export * from "./environmentProxy.ts";
export * from "./capabilities.ts";
export * from "./handoffTransfer.ts";
export * from "./leadLink.ts";
export * from "./projectResolve.ts";
export * from "./remoteOrchestration.ts";
export * from "./remoteWorker.ts";
export * from "./desktop.ts";
export * from "./lens.ts";
export * from "./git.ts";
export * from "./githubIssues.ts";
export * from "./externalSkills.ts";
export * from "./globalAgentContext.ts";
export * from "./governance.ts";
export * from "./modelInstructions.ts";
export * from "./hatch.ts";
export * from "./live.ts";
export * from "./mcpServer.ts";
export * from "./performance.ts";
export * from "./preview.ts";
export * from "./provider.ts";
export * from "./providerAuth.ts";
export * from "./prWatch.ts";
export * from "./relay.ts";
export * from "./rpc.ts";
export * from "./schedule.ts";
export * from "./automation.ts";
export * from "./secrets.ts";
export * from "./selfDev.ts";
export * from "./skillSources.ts";
export * from "./skillsHub.ts";
export * from "./speech.ts";
export * from "./ssh.ts";
export * from "./sshEnvironment.ts";
export * from "./update.ts";
export * from "./fleetUpdate.ts";
export * from "./usage.ts";
export * from "./viz.ts";
export * from "./workspace.ts";
export * from "./worktree.ts";
export * from "./worktreeSlots.ts";
export * from "./threadStatus.ts";
export * from "./threadTriage.ts";
export * from "./contextBudget.ts";
export * from "./contextEstimate.ts";
export * from "./agentScratchpad.ts";
export * from "./cloud.ts";
export * from "./cloudFleetState.ts";
export * from "./cloudLocal.ts";
export * from "./cloudTelemetry.ts";
export * from "./gitRemoteUrl.ts";
export * from "./usageLimits.ts";
export * from "./verification.ts";
export * from "./checkoutFile.ts";
export * from "./threadContext.ts";
export * from "./turnUsage.ts";
export * from "./promptChips.ts";
export * from "./threadAttachments.ts";
export * from "./captain.ts";
export * from "./drive.ts";
export * from "./threadActions.ts";
export * from "./goalSwarm.ts";
export * from "./threadAsk.ts";
export * from "./workSplit.ts";

export const ServerPushEvent = Schema.Union([
  ...Rpc.ServerPushEvent.members,
  ...WorkspaceChangedEvent.members,
]);
export type ServerPushEvent = typeof ServerPushEvent.Type;

export const ServerWsMessage = Schema.Union([
  ...Rpc.ServerWsMessage.members,
  ...WorkspaceChangedEvent.members,
]);
export type ServerWsMessage = typeof ServerWsMessage.Type;
