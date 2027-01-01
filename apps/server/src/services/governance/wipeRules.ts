import path from "node:path";
import type { ShellInvocation } from "./shellCommands.ts";
import type { ShellWord } from "./shellWords.ts";
import {
  ask,
  deny,
  hasFlag,
  type InvocationRule,
  operands,
  type PolicyContext,
} from "./policyTypes.ts";

type Reach = "root" | "system" | "home" | "workspace" | "outside" | "inside" | "disposable";

const DISPOSABLE =
  /^(?:node_modules|dist|build|out|target|coverage|tmp|temp|\.next|\.nuxt|\.turbo|\.cache|\.vite|\.output|\.parcel-cache|\.svelte-kit|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.venv|venv|__pycache__|playwright-report|test-results|storybook-static)$/;
const TEMP_ROOTS = ["/tmp", "/var/tmp", "/private/tmp"];

const contains = (parent: string, child: string) => {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

const isTemporary = (target: string) =>
  TEMP_ROOTS.some((root) => target !== root && contains(root, target));

/** What a delete of `target` reaches. A trailing glob reaches all of its folder. */
const reachOf = (target: string, cwd: string, context: PolicyContext): Reach => {
  const folder =
    target.replace(/(?:^|\/)(?:\*{1,2}|\.\*|\.\[!\.\]\*|\{\*,\.\*\})$/, "") ||
    (target.startsWith("/") ? "/" : ".");
  const resolved = path.resolve(cwd, folder);
  if (resolved === path.parse(resolved).root) return "root";
  if (contains(resolved, context.home)) return "home";
  if (contains(resolved, context.cwd) || path.basename(resolved) === ".git") return "workspace";
  if (isTemporary(resolved) && !contains(context.cwd, resolved)) return "disposable";
  if (path.dirname(resolved) === path.parse(resolved).root) return "system";
  if (!contains(context.cwd, resolved)) return "outside";
  const inside = path.relative(context.cwd, resolved).split(path.sep);
  return inside.some((segment) => DISPOSABLE.test(segment)) ? "disposable" : "inside";
};

const WIPE_LABEL = {
  root: "the filesystem root",
  system: "a top-level system folder",
  home: "the home folder",
  workspace: "the whole workspace or its git history",
} as const;

const judgeTarget = (word: ShellWord, invocation: ShellInvocation, context: PolicyContext) => {
  const bare = word.dynamic ? word.whenEmpty : word.value;
  if (invocation.cwd === null && !path.isAbsolute(bare))
    return word.glob || bare === "." || bare === ""
      ? deny("floor.empty-variable-wipe", "Deletes everything in a folder set by a variable.")
      : ask("floor.unknown-target", "Deletes files in a folder Scuttle cannot resolve.");
  if (word.dynamic && bare === "")
    return ask("floor.unknown-target", "Deletes a path set by a variable.");

  const reach = reachOf(bare, invocation.cwd ?? context.cwd, context);
  if (reach === "root" || reach === "system" || reach === "home" || reach === "workspace")
    return word.dynamic
      ? deny("floor.empty-variable-wipe", `Deletes ${WIPE_LABEL[reach]} if a variable is empty.`)
      : deny(`floor.wipe-${reach}`, `Deletes ${WIPE_LABEL[reach]}.`);
  if (word.dynamic) return ask("floor.unknown-target", "Deletes a path set by a variable.");
  if (reach === "outside")
    return ask("builtin.delete-outside", "Deletes files outside the workspace.");
  return reach === "inside" ? ask("builtin.delete-source", "Deletes a workspace folder.") : null;
};

const targetsOf = (invocation: ShellInvocation): ReadonlyArray<ShellWord> | null => {
  const { name, args } = invocation;
  const paths = () => {
    const kept = new Set(operands(invocation));
    return args.filter(({ value }) => kept.has(value));
  };
  if (name === "rm") return hasFlag(invocation, "rR", /^--recursive$/) ? paths() : null;
  if (name === "rimraf" || name === "del-cli") return paths();
  if (name === "chmod" || name === "chown" || name === "chgrp")
    return hasFlag(invocation, "R", /^--recursive$/) ? paths().slice(1) : null;
  if (name === "find" && args.some(({ value }) => value === "-delete")) {
    const end = args.findIndex(({ value }) => value.startsWith("-"));
    const filtered = args.some(({ value }) => /^-(?:i?name|i?path|i?regex)$/.test(value));
    return filtered ? null : args.slice(0, end);
  }
  return null;
};

export const wipeFloor: InvocationRule = (invocation, context) => {
  const targets = targetsOf(invocation);
  if (!targets) return null;
  if (targets.length === 0)
    return ask("floor.unknown-target", "Deletes files named by another command.");
  const matches = targets.flatMap((word) => judgeTarget(word, invocation, context) ?? []);
  return matches.find(({ verdict }) => verdict === "deny") ?? matches[0] ?? null;
};

const BLOCK_DEVICE = /^\/dev\/(?!null$|zero$|full$|std(?:in|out|err)$|tty|fd\/|shm\/|tcp\/|udp\/)/;

export const deviceFloor: InvocationRule = ({ name, args, redirects }) => {
  const writes = [
    ...redirects.flatMap(({ operator, target }) => (operator.includes(">") ? [target.value] : [])),
    ...(name === "dd" ? args.map(({ value }) => value.replace(/^of=/, "")) : []),
  ];
  if (name?.startsWith("mkfs") || name === "wipefs" || writes.some((to) => BLOCK_DEVICE.test(to)))
    return deny("floor.disk-write", "Overwrites a disk or device.");
  return null;
};

/** True when a write to `target` stays in the workspace or a temporary folder. */
export const isWorkspaceWrite = (target: string, cwd: string | null, context: PolicyContext) => {
  if (cwd === null && !path.isAbsolute(target)) return false;
  const resolved = path.resolve(cwd ?? context.cwd, target);
  return contains(context.cwd, resolved) || isTemporary(resolved);
};
