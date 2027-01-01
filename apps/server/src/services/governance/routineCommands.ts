import path from "node:path";
import { isLoopbackOnly } from "./exfilRules.ts";
import { readGitCall } from "./gitRules.ts";
import {
  allow,
  hasFlag,
  operands,
  type InvocationRule,
  type PolicyContext,
} from "./policyTypes.ts";
import type { ShellInvocation } from "./shellCommands.ts";
import { isWorkspaceWrite } from "./wipeRules.ts";

const words = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/));

const READ_AND_SHELL = words(`
  ls cat bat head tail rg ag grep egrep fgrep fd wc sort uniq cut tr sed jq yq diff cmp comm tree
  stat file du df pwd cd pushd popd echo printf true false test [ : date basename dirname realpath
  readlink which type whereis whoami id groups uname hostname printenv export set unset sleep wait
  seq nproc free ps lsof pgrep column paste md5sum sha1sum sha256sum shasum cksum xxd hexdump od
  strings less more nl tac rev fold fmt expand tput clear read shift return exit break continue trap
  local declare readonly typeset let getopts shopt hash ulimit umask jobs fg bg disown kill tsort
  sqlite3 ffprobe identify man help expr bc rmdir getconf locale arch uptime
`);
const BUILD_TOOLS = words(`
  bun node npm npx pnpm pnpx yarn bunx deno tsx ts-node tsc python python3 pip pip3 uv uvx poetry
  pipenv pytest ruff mypy pyright black isort flake8 tox nox cargo rustc rustfmt rustup go gofmt
  golangci-lint make just task cmake ctest ninja meson bazel gradle gradlew mvn mvnw dotnet swift
  swiftc xcodebuild xcrun ruby bundle rake rspec rubocop php composer phpunit java javac kotlinc
  gcc g++ clang clang++ clang-format clang-tidy ld ar vitest jest mocha playwright cypress eslint
  prettier oxlint oxfmt biome turbo nx vite next astro tailwindcss esbuild rollup webpack
  shellcheck shfmt actionlint hadolint mix elixir zig sbt stack cabal ghc dart flutter
`);
const INLINE_CODE = /^(?:-c|-e|-p|-pe|-E|-r|--eval|--print|eval|-)$/;
const INTERPRETERS = words("bun node deno tsx ts-node python python3 ruby php elixir java");
const WRAPPERS = words(
  "env nohup command builtin exec nice ionice setsid stdbuf timeout time xargs",
);
const GIT_ROUTINE = words(`
  status diff log show add commit checkout switch branch fetch pull push merge rebase cherry-pick
  revert worktree tag rev-parse ls-files ls-tree grep blame describe restore rm mv init clone bisect
  reflog notes shortlog cat-file merge-base rev-list for-each-ref symbolic-ref ls-remote apply am
  format-patch show-ref name-rev check-ignore count-objects reset sparse-checkout diff-tree
  diff-index hash-object var help version
`);
const GIT_READ_ONLY: ReadonlyMap<string, RegExp> = new Map([
  ["config", /^(?:--get\S*|--list|-l|get|list)(?:\s|$)/],
  ["remote", /^(?:-v|show|get-url|$)/],
  ["submodule", /^(?:status|update|init|summary|$)/],
  ["stash", /^(?:list|show|push|pop|apply|save|-|$)/],
]);
const GH_ROUTINE: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["pr", words("view list diff checks status create edit comment checkout ready review")],
  ["issue", words("view list status create edit comment develop")],
  ["run", words("view list watch download")],
  ["workflow", words("view list")],
  ["repo", words("view list")],
  ["release", words("view list download")],
  ["label", words("list")],
  ["auth", words("status")],
  ["search", words("issues prs repos code commits")],
]);
const DOCKER_ROUTINE = words(
  "ps images logs inspect build version info top stats port diff compose events",
);
const COMPOSE_ROUTINE = words("ps logs build up config images top version ls");
/** Variables that change which program a command runs. */
const HIJACKING_VARIABLE =
  /^(?:PATH|LD_\w+|DYLD_\w+|GIT_\w*(?:COMMAND|SSH|EDITOR|PAGER|ASKPASS|CONFIG)\w*|NODE_OPTIONS|BASH_ENV|ENV|PYTHONSTARTUP|PERL5OPT|RUBYOPT|PROMPT_COMMAND|IFS)$/;
const FILE_WRITERS = words("tee touch mkdir truncate");
const FILE_MOVERS = words("cp mv ln install rsync");
const STREAMS = /^(?:\/dev\/(?:null|stdout|stderr|stdin|tty|fd\/\d+)|&?\d+|-)$/;

const values = (invocation: ShellInvocation) => invocation.args.map(({ value }) => value);

const isGitRoutine = (invocation: ShellInvocation): boolean => {
  const git = readGitCall(invocation);
  if (!git || git.setsConfig) return false;
  const rest = git.args.join(" ");
  if (/(?:^|\s)(?:--upload-pack|--receive-pack|--exec|-x)(?:[=\s]|$)|\bext::/.test(rest))
    return false;
  return GIT_ROUTINE.has(git.subcommand) || GIT_READ_ONLY.get(git.subcommand)?.test(rest) === true;
};

const isForgeRoutine = (invocation: ShellInvocation): boolean => {
  const [group = "", action = ""] = operands(invocation);
  if (group === "api")
    return (
      !invocation.hasInlineInput &&
      !values(invocation).some((arg) =>
        /^(?:-X|--method|-[fF]|--field|--raw-field|--input)/.test(arg),
      )
    );
  return GH_ROUTINE.get(group)?.has(action) === true;
};

const isContainerRoutine = (invocation: ShellInvocation): boolean => {
  const [action = "", nested = ""] = operands(invocation);
  if (action !== "compose") return DOCKER_ROUTINE.has(action);
  return COMPOSE_ROUTINE.has(nested);
};

const runsInlineCode = (invocation: ShellInvocation): boolean => {
  if (!INTERPRETERS.has(invocation.name ?? "")) return false;
  const [first] = values(invocation);
  const beforeScript = values(invocation).slice(
    0,
    values(invocation).findIndex((arg) => !arg.startsWith("-")) + 1 || undefined,
  );
  if (beforeScript.some((arg) => INLINE_CODE.test(arg))) return true;
  return first === undefined && (invocation.hasInlineInput || invocation.upstream.length > 0);
};

const isLocalProgram = (program: string, cwd: string | null, context: PolicyContext) => {
  if (!program.includes("/") || (cwd === null && !path.isAbsolute(program))) return false;
  const relative = path.relative(context.cwd, path.resolve(cwd ?? context.cwd, program));
  return !relative.startsWith("..") && !path.isAbsolute(relative);
};

const keepsWritesInWorkspace = (invocation: ShellInvocation, context: PolicyContext): boolean => {
  const inside = (target: string) =>
    STREAMS.test(target) || isWorkspaceWrite(target, invocation.cwd, context);
  const redirects = invocation.redirects.filter(({ operator }) => operator.includes(">"));
  if (redirects.some(({ target }) => target.dynamic || !inside(target.value))) return false;
  const paths = operands(invocation);
  if (FILE_WRITERS.has(invocation.name ?? "")) return paths.every(inside);
  if (!FILE_MOVERS.has(invocation.name ?? "")) return true;
  const written = invocation.name === "mv" ? paths : paths.slice(-1);
  return written.every(inside);
};

const isRoutine = (invocation: ShellInvocation, context: PolicyContext): boolean => {
  const { name, program } = invocation;
  if (name === null) return false;
  if (invocation.assigns.some((key) => HIJACKING_VARIABLE.test(key))) return false;
  if (name === "") return true;
  if (runsInlineCode(invocation)) return false;
  if (READ_AND_SHELL.has(name) || BUILD_TOOLS.has(name)) return true;
  if (WRAPPERS.has(name) || FILE_WRITERS.has(name)) return true;
  if (FILE_MOVERS.has(name)) return !values(invocation).some((arg) => /^[\w.@-]+:/.test(arg));
  if (name === "git") return isGitRoutine(invocation);
  if (name === "gh") return isForgeRoutine(invocation);
  if (name === "docker" || name === "podman") return isContainerRoutine(invocation);
  if (name === "curl" || name === "wget") return isLoopbackOnly(invocation);
  if (name === "awk" || name === "gawk")
    return !values(invocation).some((arg) => /system\s*\(|\|\s*(?:getline|")|"\s*\|/.test(arg));
  // The commands `find` starts are judged on their own.
  if (name === "find") return !values(invocation).includes("-delete");
  // A recursive delete that got here only reaches folders that builds recreate.
  if (name === "rm")
    return (
      hasFlag(invocation, "rR", /^--recursive$/) ||
      invocation.args.every(
        ({ value, dynamic, glob }) =>
          value.startsWith("-") ||
          (!dynamic &&
            !(glob && /^(?:.*\/)?\*$/.test(value)) &&
            isWorkspaceWrite(value, invocation.cwd, context)),
      )
    );
  if (name === "chmod")
    return operands(invocation)
      .slice(1)
      .every((target) => isWorkspaceWrite(target, invocation.cwd, context));
  if (["sh", "bash", "zsh", "dash"].includes(name)) {
    if (values(invocation).some((arg) => /^-[a-z]*c/.test(arg))) return true;
    const [script] = operands(invocation);
    return (
      script !== undefined &&
      isLocalProgram(`./${script}`.replace(/^\.\/\//, "/"), invocation.cwd, context)
    );
  }
  if (name === "source" || name === ".") {
    const [script] = operands(invocation);
    return script !== undefined && isWorkspaceWrite(script, invocation.cwd, context);
  }
  return isLocalProgram(program, invocation.cwd, context);
};

/** Development commands auto mode runs on its own. Anything it does not list asks. */
export const routineCommand: InvocationRule = (invocation, context) =>
  isRoutine(invocation, context) && keepsWritesInWorkspace(invocation, context)
    ? allow("builtin.routine-command", "Routine development command.")
    : null;
