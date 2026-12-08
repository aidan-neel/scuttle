import type { LinkedEnvironment, SshDeviceHostConfig } from "@scuttle/contracts";
import type { TunnelEnvironment, TunnelErrorReason } from "./TunnelService.ts";
import { isValidSshTarget } from "./tunnelTargets.ts";

export type EnvironmentOutcome =
  | { readonly kind: "ok"; readonly environment: TunnelEnvironment }
  | { readonly kind: "error"; readonly reason: TunnelErrorReason; readonly detail: string };

const hostPart = (target: string) => target.slice(target.lastIndexOf("@") + 1).toLowerCase();

const shortName = (host: string) => host.split(".")[0] ?? host;

/** Prefers a configured SSH host whose target matches the machine's hostname or whose label matches its name. */
export const matchSshHost = (
  environment: Pick<LinkedEnvironment, "name" | "hostname">,
  hosts: ReadonlyArray<SshDeviceHostConfig>,
): SshDeviceHostConfig | null => {
  const hostname = environment.hostname.toLowerCase();
  const short = shortName(hostname);
  const byHost = hosts.find((host) => {
    const candidate = hostPart(host.target);

    return candidate === hostname || candidate === short || shortName(candidate) === short;
  });
  if (byHost !== undefined) return byHost;

  const name = environment.name.toLowerCase();

  return hosts.find((host) => host.label.toLowerCase() === name) ?? null;
};

const failure = (reason: TunnelErrorReason, detail: string): EnvironmentOutcome => ({
  kind: "error",
  reason,
  detail,
});

export const resolveLinkedEnvironment = (
  id: LinkedEnvironment["id"],
  environments: ReadonlyArray<LinkedEnvironment>,
  hosts: ReadonlyArray<SshDeviceHostConfig>,
): EnvironmentOutcome => {
  const environment = environments.find((candidate) => candidate.id === id);
  if (environment === undefined) {
    return failure(
      "environment",
      `Environment ${id} is not linked to this account. Link the machine with \`scuttle pair\` on it first.`,
    );
  }
  if (environment.status !== "online") {
    return failure(
      "environment",
      `${environment.name} is offline. Start Scuttle on it and try again.`,
    );
  }

  const host = matchSshHost(environment, hosts);
  const target = host?.target ?? environment.hostname;
  if (!isValidSshTarget(target)) {
    return failure(
      "environment",
      `${environment.name} reports a hostname that is not a valid SSH target. Add an SSH device host for it in settings.`,
    );
  }

  return {
    kind: "ok",
    environment: {
      id: environment.id,
      name: environment.name,
      ssh: {
        target,
        ...(host?.port === undefined ? {} : { port: host.port }),
        ...(host?.identityFile === undefined ? {} : { identityFile: host.identityFile }),
      },
    },
  };
};
