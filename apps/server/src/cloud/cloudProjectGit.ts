import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseGitRemote, type SanitizedGitRemote } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { type CommandResult, runCommand } from "../services/gitForge/processRunner.ts";
import { redactSecrets } from "../services/gitForge/redact.ts";
import { CloudRequestError } from "./cloudErrors.ts";

const CLONE_TIMEOUT_MS = 10 * 60_000;

const invalid = (detail: string, status = 400) => new CloudRequestError({ status, detail });

/** The sanitized `origin` remote of a checkout, or null when it has none Scuttle can sync. */
export const readOriginRemote = (path: string) =>
  runCommand(["git", "remote", "get-url", "origin"], { cwd: path, timeoutMs: 5_000 }).pipe(
    Effect.map((result): SanitizedGitRemote | null => {
      if (result.exitCode !== 0) return null;
      const parsed = parseGitRemote(result.stdout.trim());

      return parsed.ok ? parsed.remote : null;
    }),
  );

const hasSegment = (raw: string, segment: string) => raw.split(/[\\/]/).includes(segment);

const realAncestor = (path: string): string => {
  let current = path;
  const rest: string[] = [];
  while (!NodeFS.existsSync(current)) {
    const parent = NodePath.dirname(current);
    if (parent === current) break;
    rest.unshift(NodePath.basename(current));
    current = parent;
  }

  return NodePath.join(NodeFS.realpathSync(current), ...rest);
};

const isInside = (root: string, path: string) => {
  const relative = NodePath.relative(root, path);

  return relative.length > 0 && !relative.startsWith("..") && !NodePath.isAbsolute(relative);
};

/** Expands `~`, rejects `..`, and requires a full path. Symlinks resolve, so the check sees the real target. */
export const resolveLocalPath = (raw: string, homeDir: string) => {
  const trimmed = raw.trim();
  if (/\p{Cc}/u.test(trimmed))
    return Effect.fail(invalid("Folder paths can't contain control characters."));
  if (hasSegment(trimmed, "..")) return Effect.fail(invalid("Folder paths can't contain “..”."));

  const expanded =
    trimmed === "~" || trimmed.startsWith("~/")
      ? NodePath.join(homeDir, trimmed.slice(1))
      : trimmed;
  if (!NodePath.isAbsolute(expanded)) {
    return Effect.fail(invalid("Enter a full folder path, like ~/Projects/app."));
  }

  return Effect.try({
    try: () => realAncestor(NodePath.resolve(expanded)),
    catch: () => invalid(`Scuttle can't read ${expanded}.`),
  });
};

/** A clone folder must sit inside the home folder or beside an existing project. */
export const confineDestination = (path: string, roots: ReadonlyArray<string>) =>
  roots.some((root) => isInside(realAncestor(root), path))
    ? Effect.succeed(path)
    : Effect.fail(
        invalid(
          `Clone into a folder inside your home folder or next to an existing project, not ${path}.`,
        ),
      );

export type DestinationState =
  | { readonly kind: "missing" }
  | { readonly kind: "empty" }
  | { readonly kind: "repository"; readonly remote: SanitizedGitRemote | null }
  | { readonly kind: "occupied" };

export const inspectDestination = (path: string) =>
  Effect.gen(function* () {
    if (!NodeFS.existsSync(path)) return { kind: "missing" } satisfies DestinationState;
    if (!NodeFS.statSync(path).isDirectory())
      return { kind: "occupied" } satisfies DestinationState;
    if (NodeFS.readdirSync(path).length === 0) return { kind: "empty" } satisfies DestinationState;
    if (!NodeFS.existsSync(NodePath.join(path, ".git"))) {
      return { kind: "occupied" } satisfies DestinationState;
    }

    return { kind: "repository", remote: yield* readOriginRemote(path) } satisfies DestinationState;
  });

const describeCloneFailure = (result: CommandResult, remote: SanitizedGitRemote): string => {
  if (result.timedOut) {
    return "Cloning took longer than 10 minutes and was stopped. Check your connection and try again.";
  }

  const text = redactSecrets(result.stderr);
  const { host, path } = remote;
  if (/Permission denied \(publickey|Host key verification failed/i.test(text)) {
    return `SSH could not sign in to ${host}. Add your SSH key there and run ssh -T git@${host} once, or use the https URL.`;
  }
  if (
    /Authentication failed|could not read Username|terminal prompts disabled|\b403\b/i.test(text)
  ) {
    return `${host} asked for credentials. Sign in with your Git credential helper (for GitHub, gh auth login), then try again.`;
  }
  if (/Repository not found|not found|does not appear to be a git repository/i.test(text)) {
    return `${host} has no repository at ${path}, or your account can't see it.`;
  }
  if (
    /Could not resolve host|unable to access|Connection (?:timed out|refused)|Network is unreachable/i.test(
      text,
    )
  ) {
    return `Couldn't reach ${host}. Check your network connection and try again.`;
  }
  const line = text
    .split("\n")
    .find((entry) => entry.trim().length > 0)
    ?.trim();

  return `git clone failed${line === undefined ? "." : `: ${line.slice(0, 300)}`}`;
};

const cloneEnv = (): Record<string, string> =>
  process.env["GIT_SSH_COMMAND"] === undefined ? { GIT_SSH_COMMAND: "ssh -o BatchMode=yes" } : {};

/**
 * Runs `git clone -- <url> <dest>` without prompts and with a time limit. The URL went through
 * `parseGitRemote`, and `--` stops either argument from being read as an option. A failed clone
 * removes only a folder it created.
 */
export const cloneRepository = (
  remote: SanitizedGitRemote,
  destination: string,
  existed: boolean,
) =>
  Effect.gen(function* () {
    const parent = NodePath.dirname(destination);
    yield* Effect.try({
      try: () => NodeFS.mkdirSync(parent, { recursive: true }),
      catch: () =>
        invalid(`Scuttle couldn't create ${parent}. Check that the folder is writable.`, 500),
    });

    const result = yield* runCommand(
      [
        "git",
        "-c",
        "protocol.file.allow=never",
        "-c",
        "protocol.ext.allow=never",
        "clone",
        "--",
        remote.url,
        destination,
      ],
      { cwd: parent, timeoutMs: CLONE_TIMEOUT_MS, env: cloneEnv() },
    );
    if (result.exitCode === 0) return;

    if (!existed) NodeFS.rmSync(destination, { recursive: true, force: true });

    return yield* Effect.fail(invalid(describeCloneFailure(result, remote), 502));
  });

const commonParent = (paths: ReadonlyArray<string>): string | null => {
  const counts = new Map<string, number>();
  for (const path of paths) {
    const parent = NodePath.dirname(path);
    counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  const ranked = [...counts.entries()].toSorted((a, b) => b[1] - a[1]);

  return ranked[0]?.[0] ?? null;
};

/** Where a project clones by default: beside most existing projects, else `~/Projects/<name>`. */
export const suggestInstallPath = (
  name: string,
  projectPaths: ReadonlyArray<string>,
  homeDir: string,
): string => {
  const parent = commonParent(projectPaths.filter((path) => isInside(homeDir, path)));

  return NodePath.join(parent ?? NodePath.join(homeDir, "Projects"), name);
};
