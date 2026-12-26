import type {
  EnvironmentConnection,
  FleetEnvironment,
  SshEnvironment,
  SshEnvironmentState,
} from "@scuttle/contracts";

const toConnection = (state: SshEnvironmentState): EnvironmentConnection => {
  switch (state.kind) {
    case "idle":
      return { kind: "idle" };
    case "connecting":
      return { kind: "connecting" };
    case "connected":
      return { kind: "connected", route: "ssh", rttMs: state.rttMs };
    case "failed":
      return { kind: "unavailable", reason: "offline", message: state.message };
  }
};

export const sshFleetEnvironment = ({ environment, state }: SshEnvironment): FleetEnvironment => ({
  environment,
  isSelf: false,
  connection: toConnection(state),
});
