import type { Database } from "bun:sqlite";
import type { ProviderConfig } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import { agentBridgeEnv } from "../auth/serverToken.ts";
import { helperModelEnv } from "../providers/claudeEnv.ts";
import { workerMemoryEnv } from "../providers/workerEnv.ts";
import { readDelegationByChildThreadId } from "./agent/agentWorkStore.ts";
import { agentDeviceEnv } from "./device/agentDeviceEnv.ts";

/** Server settings that every turn start passes along. */
export interface TurnLaunchConfig {
  readonly authToken: string;
  readonly skillsRoot?: string | undefined;
  readonly personalSkillsDir?: string | undefined;
  readonly agentSkillDirs?: ReadonlyArray<string> | undefined;
}

export const turnLaunchConfig = ({
  authToken,
  skillsRoot,
  personalSkillsDir,
  agentSkillDirs,
}: TurnLaunchConfig): TurnLaunchConfig => ({
  authToken,
  skillsRoot,
  personalSkillsDir,
  agentSkillDirs,
});

export const buildTurnExtraEnv = (input: {
  readonly db: Database;
  readonly threadId: ThreadId;
  readonly apiBaseUrl: string;
  readonly authToken: string;
  readonly skillsRoot?: string | undefined;
  readonly agentId?: string | undefined;
  readonly delegationId?: string | undefined;
  readonly providerConfig: ProviderConfig;
}): Record<string, string> => ({
  ...agentBridgeEnv(input.apiBaseUrl, input.authToken),
  ...omitUndefined({
    SCUTTLE_SKILLS_DIR: input.skillsRoot || undefined,
    SCUTTLE_AGENT_ID: input.agentId || undefined,
    SCUTTLE_DELEGATION_ID: input.delegationId || undefined,
  }),
  // Read from the delegation so every later turn of the worker keeps the setting.
  ...helperModelEnv(readDelegationByChildThreadId(input.db, input.threadId)?.modelSelection),
  ...agentDeviceEnv(input.db),
  ...(input.delegationId
    ? workerMemoryEnv(input.providerConfig.env?.NODE_OPTIONS ?? process.env.NODE_OPTIONS)
    : {}),
});
