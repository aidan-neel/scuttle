import { type Creds, readCreds } from "../creds.ts";
import { runDaemon } from "../daemon.ts";
import { type CliDeps, say, warn } from "../deps.ts";
import { serviceManager, serviceSpec } from "../service/manager.ts";
import type { InstallOutcome, ServiceManager, ServiceState } from "../service/model.ts";

const USAGE = "Usage: scuttle service <install|uninstall|status|restart|run>";

type ManagedAction = (deps: CliDeps, manager: ServiceManager) => Promise<number>;

const ACTIONS: Readonly<Record<string, ManagedAction>> = {
  install: installForSavedPairing,
  uninstall: uninstall,
  status: printStatus,
  restart: restart,
};

export async function serviceCommand(deps: CliDeps, action: string | undefined): Promise<number> {
  if (action === "run") return runDaemon(deps);

  const run = action === undefined ? undefined : ACTIONS[action];

  if (run === undefined) {
    warn(deps, USAGE);

    return 2;
  }

  const manager = serviceManager(deps);

  if (manager === null) {
    warn(deps, unsupported(deps));

    return 1;
  }

  return run(deps, manager);
}

/** Installs and starts the service. Pairing still succeeds when this cannot, so it only reports. */
export async function installService(deps: CliDeps, creds: Creds): Promise<boolean> {
  const manager = serviceManager(deps);

  if (manager === null) {
    warn(deps, unsupported(deps));

    return false;
  }

  return install(deps, manager, creds);
}

export async function removeService(deps: CliDeps): Promise<boolean> {
  const manager = serviceManager(deps);

  return manager !== null && remove(deps, manager);
}

export async function describeService(deps: CliDeps): Promise<{ text: string; running: boolean }> {
  const manager = serviceManager(deps);

  if (manager === null) return { text: `not supported on ${deps.platform}`, running: false };

  const state = await manager.status();

  return { text: label(state), running: state.kind === "running" };
}

function label(state: ServiceState): string {
  switch (state.kind) {
    case "running":
      return "running";
    case "not-installed":
      return "not installed";
    case "stopped":
      return `stopped (${state.detail})`;
    case "unknown":
      return `unknown (${state.detail})`;
  }
}

async function install(deps: CliDeps, manager: ServiceManager, creds: Creds): Promise<boolean> {
  let outcome: InstallOutcome;

  try {
    outcome = await manager.install(serviceSpec(deps, creds));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);

    warn(deps, `Could not write the background service (${reason}).`);
    warn(deps, "Fix the problem, then run `scuttle service install`.");

    return false;
  }

  if (outcome.kind === "not-started") {
    warn(deps, `Could not start the background service (${outcome.reason}).`);
    warn(deps, outcome.hint);
  } else {
    say(deps, "✓ Background service running. This machine stays online across restarts and sleep.");
  }

  for (const note of outcome.notes) say(deps, `  ${note}`);

  if (outcome.kind === "running") say(deps, `  Logs: ${manager.logs}`);

  return outcome.kind === "running";
}

async function remove(deps: CliDeps, manager: ServiceManager): Promise<boolean> {
  const outcome = await manager.uninstall();

  if (outcome.kind === "not-installed") return false;

  say(deps, `✓ Removed the background service (${manager.definitionPath}).`);

  if (outcome.stopFailure !== null) {
    warn(deps, `  It may still be running: ${outcome.stopFailure}`);
  }

  return true;
}

async function installForSavedPairing(deps: CliDeps, manager: ServiceManager): Promise<number> {
  const state = readCreds(deps);

  if (state.kind !== "ok") {
    warn(deps, "Not paired. Run `scuttle pair`; it installs the background service for you.");

    return 1;
  }

  return (await install(deps, manager, state.creds)) ? 0 : 1;
}

async function uninstall(deps: CliDeps, manager: ServiceManager): Promise<number> {
  if (!(await remove(deps, manager))) say(deps, "The background service is not installed.");

  return 0;
}

async function printStatus(deps: CliDeps, manager: ServiceManager): Promise<number> {
  const state = await manager.status();

  say(deps, `Service:      ${label(state)}`);

  if (state.kind !== "not-installed") {
    say(deps, `Definition:   ${manager.definitionPath}`);
    say(deps, `Logs:         ${manager.logs}`);
  }

  return state.kind === "running" ? 0 : 1;
}

async function restart(deps: CliDeps, manager: ServiceManager): Promise<number> {
  const outcome = await manager.restart();

  if (outcome.kind === "restarted") {
    say(deps, "✓ Background service restarted.");

    return 0;
  }

  warn(
    deps,
    outcome.kind === "not-installed"
      ? "The background service is not installed. Run `scuttle service install`."
      : `Could not restart the background service: ${outcome.reason}`,
  );

  return 1;
}

const unsupported = (deps: CliDeps): string =>
  `A background service is not supported on ${deps.platform} yet. Keep \`scuttle service run\` open in a terminal to stay online.`;
