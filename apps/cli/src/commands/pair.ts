import type { MachineInfo, OsPlatform, PairPollResponse } from "@scuttle/contracts";

import {
  backoffMs,
  describeFailure,
  heartbeat,
  pairPoll,
  pairServer,
  pairStart,
} from "../cloud.ts";
import { type Creds, readCreds, scuttleHome, writeCreds } from "../creds.ts";
import { type CliDeps, say, warn } from "../deps.ts";
import { installService } from "./service.ts";

export interface PairOptions {
  server?: string | undefined;
  name?: string | undefined;
  force: boolean;
  noService: boolean;
}

type Approved = Extract<PairPollResponse, { status: "approved" }>;

const OS_PLATFORMS: Record<string, OsPlatform> = {
  darwin: "darwin",
  linux: "linux",
  win32: "win32",
};

export async function pairCommand(deps: CliDeps, options: PairOptions): Promise<number> {
  const state = readCreds(deps);

  if (state.kind !== "missing" && !options.force) {
    warn(
      deps,
      "This machine is already paired. Run `scuttle unpair` first, or pass --force to pair again.",
    );

    return 1;
  }

  const chosen = pairServer(deps, options.server);

  if (chosen.kind === "invalid") {
    warn(deps, chosen.message);

    return 2;
  }

  const { server } = chosen;
  const info: MachineInfo = {
    name: options.name || deps.hostname,
    hostname: deps.hostname,
    os: OS_PLATFORMS[deps.platform] ?? "other",
    arch: deps.arch,
    scuttleVersion: deps.version,
  };
  const started = await pairStart(deps, server, info);

  if (started.kind !== "ok") {
    warn(deps, `Could not start pairing: ${describeFailure(server, started)}`);

    return 1;
  }

  const { code, pollSecret, approveUrl, expiresAt, intervalSeconds } = started.value;
  const minutes = Math.max(1, Math.round((Date.parse(expiresAt) - deps.now()) / 60_000));

  say(deps);
  say(deps, "  Pairing code");
  say(deps);
  say(deps, `      ${code}`);
  say(deps);
  say(deps, `  Approve it at ${approveUrl}`);
  say(deps, "  Or enter it in Scuttle → Settings → Connect & Account");
  say(deps);
  say(deps, `  Waiting for approval (the code expires in about ${minutes} min). Ctrl-C to cancel.`);

  return waitForApproval(deps, server, pollSecret, intervalSeconds, options.noService);
}

async function waitForApproval(
  deps: CliDeps,
  server: string,
  pollSecret: string,
  intervalSeconds: number,
  noService: boolean,
): Promise<number> {
  let intervalMs = Math.max(1, intervalSeconds) * 1000;
  let failures = 0;
  let delayMs = intervalMs;

  for (;;) {
    await deps.sleep(delayMs, deps.signal);

    if (deps.signal.aborted) {
      warn(deps, "Cancelled. Nothing was paired.");

      return 130;
    }

    const polled = await pairPoll(deps, server, pollSecret);

    if (polled.kind === "network" || (polled.kind === "status" && polled.status === 429)) {
      failures += 1;
      delayMs = backoffMs(intervalMs, failures);

      if (failures === 1)
        warn(
          deps,
          `  Cannot reach Scuttle Connect right now; retrying (${describeFailure(server, polled)})`,
        );

      continue;
    }

    if (polled.kind === "status") {
      warn(deps, `Pairing failed: ${polled.message}. Run \`scuttle pair\` again.`);

      return 1;
    }

    failures = 0;

    if (polled.value.status === "pending") {
      intervalMs = Math.max(1, polled.value.intervalSeconds) * 1000;
      delayMs = intervalMs;

      continue;
    }

    if (polled.value.status === "expired") {
      warn(deps, "The code expired before it was approved. Run `scuttle pair` for a new one.");

      return 1;
    }

    return finishPairing(deps, server, polled.value, noService);
  }
}

async function finishPairing(
  deps: CliDeps,
  server: string,
  approved: Approved,
  noService: boolean,
): Promise<number> {
  const creds: Creds = {
    server,
    environmentId: approved.environmentId,
    environmentName: approved.environmentName,
    accountLogin: approved.accountLogin,
    machineToken: approved.machineToken,
    pairedAt: new Date(deps.now()).toISOString(),
  };

  try {
    writeCreds(deps, creds);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);

    warn(
      deps,
      `Approved, but saving the credentials failed: ${reason}. Check that ${scuttleHome(deps)} is writable, then run \`scuttle pair --force\`.`,
    );

    return 1;
  }

  const first = await heartbeat(deps, creds, { scuttleVersion: deps.version });

  if (first.kind !== "ok") {
    warn(deps, `  First heartbeat failed (${describeFailure(server, first)}).`);
  }

  say(deps);
  say(
    deps,
    `✓ Paired "${approved.environmentName}" as ${approved.environmentId} (account ${approved.accountLogin})`,
  );

  if (noService) {
    say(deps, "Skipped the background service. Run `scuttle service install` to stay online.");
  } else {
    await installService(deps, creds);
  }

  return 0;
}
