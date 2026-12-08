import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import {
  confineDestination,
  inspectDestination,
  resolveLocalPath,
} from "../../cloud/cloudProjectGit.ts";
import { GitForgeError } from "./errors.ts";
import { REPO_SLUG } from "./githubRepos.ts";
import { commandFailure, type CommandRunner } from "./processRunner.ts";
import { redactSecrets } from "./redact.ts";

const CLONE_TIMEOUT_MS = 10 * 60_000;
const TOKEN_ENV = "SCUTTLE_GIT_CLONE_TOKEN";

const CREDENTIAL_HELPER = `!f() { test "$1" = get || exit 0; echo username=x-access-token; echo "password=$${TOKEN_ENV}"; }; f`;

const invalid = (detail: string) => new GitForgeError({ reason: "invalid", detail });

export const resolveCloneDestination = (
  raw: string,
  home: string,
): Effect.Effect<string, GitForgeError> =>
  resolveLocalPath(raw, home).pipe(
    Effect.flatMap((path) => confineDestination(path, [home])),
    Effect.flatMap((path) =>
      inspectDestination(path).pipe(
        Effect.flatMap((state) =>
          state.kind === "missing" || state.kind === "empty"
            ? Effect.succeed(path)
            : Effect.fail(invalid(`${path} already exists and is not empty.`)),
        ),
      ),
    ),
    Effect.mapError((error) => (error instanceof GitForgeError ? error : invalid(error.detail))),
  );

export const githubCloneArgv = (
  fullName: string,
  destination: string,
  withToken: boolean,
): ReadonlyArray<string> => [
  "git",
  ...(withToken
    ? ["-c", "credential.helper=", "-c", `credential.helper=${CREDENTIAL_HELPER}`]
    : []),
  "clone",
  "--",
  `https://github.com/${fullName}.git`,
  destination,
];

export const cloneGithubRepo = (input: {
  readonly runner: CommandRunner;
  readonly fullName: string;
  readonly destination: string;
  readonly token: string | null;
}): Effect.Effect<void, GitForgeError> =>
  Effect.gen(function* () {
    if (!REPO_SLUG.test(input.fullName)) {
      return yield* invalid(`“${input.fullName}” is not an owner/name repository.`);
    }
    NodeFS.mkdirSync(NodePath.dirname(input.destination), { recursive: true });
    const argv = githubCloneArgv(input.fullName, input.destination, input.token !== null);
    const result = yield* input.runner(argv, {
      timeoutMs: CLONE_TIMEOUT_MS,
      ...(input.token !== null ? { env: { [TOKEN_ENV]: input.token } } : {}),
    });
    if (result.exitCode === 0) return;
    const knownSecrets = input.token === null ? [] : [input.token];
    return yield* new GitForgeError({
      reason: "rejected",
      detail: redactSecrets(commandFailure(result, "git clone failed"), knownSecrets),
    });
  });
