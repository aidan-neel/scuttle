import type { Database } from "bun:sqlite";
import type { DeviceSettings } from "@scuttle/contracts";
import type { AgentDeviceEndpoint } from "./DeviceHost.ts";

type AgentEnvProvider = () => Readonly<Record<string, string>>;

const providers = new WeakMap<Database, AgentEnvProvider>();

/** Lets turn dispatch read the agent-device endpoint without depending on DeviceService. */
export const registerAgentDeviceEnv = (db: Database, provider: AgentEnvProvider): void => {
  providers.set(db, provider);
};

export const agentDeviceEnv = (db: Database): Readonly<Record<string, string>> =>
  providers.get(db)?.() ?? {};

export const agentDeviceEnvFor = (
  settings: Pick<DeviceSettings, "enabled" | "agentsCanUseDevices">,
  endpoint: AgentDeviceEndpoint | null,
): Readonly<Record<string, string>> =>
  settings.enabled && settings.agentsCanUseDevices && endpoint !== null
    ? {
        AGENT_DEVICE_DAEMON_BASE_URL: endpoint.baseUrl,
        AGENT_DEVICE_DAEMON_AUTH_TOKEN: endpoint.token,
      }
    : {};
