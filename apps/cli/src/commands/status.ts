import { describeFailure, heartbeat, resolveServer } from "../cloud.ts";
import { readCreds } from "../creds.ts";
import { type CliDeps, say, warn } from "../deps.ts";

export async function statusCommand(
  deps: CliDeps,
  options: { server?: string | undefined },
): Promise<number> {
  const state = readCreds(deps);

  if (state.kind === "missing") {
    warn(deps, "Not paired. Run `scuttle pair` to link this machine.");

    return 1;
  }

  if (state.kind === "invalid") {
    warn(
      deps,
      "The saved credentials are unreadable. Run `scuttle unpair --force`, then `scuttle pair`.",
    );

    return 1;
  }

  const { creds } = state;
  const server = resolveServer(deps, options.server, creds);
  const beat = await heartbeat(deps, { ...creds, server }, { scuttleVersion: deps.version });

  say(deps, `Server:       ${server}`);
  say(deps, `Account:      ${creds.accountLogin}`);
  say(deps, `Environment:  ${creds.environmentName} (${creds.environmentId})`);

  if (beat.kind === "ok") {
    say(deps, `Status:       ${beat.value.status === "online" ? "Online" : "Offline"}`);

    return 0;
  }

  if (beat.kind === "status" && beat.status === 401) {
    warn(deps, "Status:       token revoked. Run `scuttle pair --force` again.");

    return 1;
  }

  warn(
    deps,
    `Status:       ${beat.kind === "network" ? `cloud unreachable (${beat.message})` : describeFailure(server, beat)}`,
  );

  return 1;
}
