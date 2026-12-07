import { describeFailure, heartbeat, serverMismatch } from "../cloud.ts";
import { readCreds } from "../creds.ts";
import { type CliDeps, say, warn } from "../deps.ts";
import { describeService } from "./service.ts";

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
  const mismatch = serverMismatch(deps, options.server, creds);

  if (mismatch !== null) {
    warn(deps, mismatch);

    return 2;
  }

  const { server } = creds;
  const service = await describeService(deps);
  const beat = await heartbeat(deps, creds, { scuttleVersion: deps.version });

  say(deps, `Server:       ${server}`);
  say(deps, `Account:      ${creds.accountLogin}`);
  say(deps, `Environment:  ${creds.environmentName} (${creds.environmentId})`);
  say(deps, `Service:      ${service.text}`);

  if (beat.kind === "ok") {
    say(deps, `Status:       ${beat.value.status === "online" ? "Online" : "Offline"}`);

    if (!service.running) {
      warn(
        deps,
        "The background service is not running, so this machine stays online only while the Scuttle app or `scuttle serve` runs. Run `scuttle service install` to keep it online.",
      );
    }

    return 0;
  }

  if (beat.kind === "status" && beat.status === 401) {
    warn(deps, "Status:       token revoked. Run `scuttle pair --force` again.");

    return 1;
  }

  warn(
    deps,
    `Status:       ${beat.kind === "network" ? `Scuttle Connect is unreachable (${beat.message})` : describeFailure(server, beat)}`,
  );

  return 1;
}
