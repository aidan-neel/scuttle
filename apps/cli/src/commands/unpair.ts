import { deleteEnvironment, describeFailure, serverMismatch } from "../cloud.ts";
import { credsPath, readCreds, removeFile } from "../creds.ts";
import { type CliDeps, say, warn } from "../deps.ts";
import { removeService } from "./service.ts";

export async function unpairCommand(
  deps: CliDeps,
  options: { server?: string | undefined; force: boolean },
): Promise<number> {
  const state = readCreds(deps);

  if (state.kind === "missing") {
    if (!(await removeService(deps))) say(deps, "Not paired. Nothing to remove.");

    return 0;
  }

  if (state.kind === "invalid") {
    if (!options.force) {
      warn(
        deps,
        "The saved credentials are unreadable. Run `scuttle unpair --force` to delete them.",
      );

      return 1;
    }

    await removeService(deps);
    removeFile(credsPath(deps));
    say(deps, "Deleted the unreadable credentials.");

    return 0;
  }

  const { creds } = state;
  const mismatch = serverMismatch(deps, options.server, creds);

  if (mismatch !== null) {
    warn(deps, mismatch);

    return 2;
  }

  const { server } = creds;
  const removed = await deleteEnvironment(deps, creds);
  const gone =
    removed.kind === "ok" || (removed.kind === "status" && [401, 404].includes(removed.status));

  if (!gone && !options.force) {
    warn(
      deps,
      `Could not unlink from Scuttle Connect: ${describeFailure(server, removed)}. Credentials kept. Retry, or pass --force to delete them anyway.`,
    );

    return 1;
  }

  await removeService(deps);
  removeFile(credsPath(deps));
  say(deps, `✓ Unpaired "${creds.environmentName}".`);

  if (!gone)
    say(
      deps,
      "Scuttle Connect was not told; remove the machine in Scuttle → Settings → Connect & Account.",
    );

  return 0;
}
