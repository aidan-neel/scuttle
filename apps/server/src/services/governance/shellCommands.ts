import path from "node:path";
import { type Command, forEachChild, parse, type SyntaxNode } from "unbash";
import { literalWord, resolveWord, type ShellVariables, type ShellWord } from "./shellWords.ts";

export interface ShellInvocation {
  /** The program's base name, or null when the shell only knows it at run time. */
  readonly name: string | null;
  /** The program as written. It has a slash when the command names a file. */
  readonly program: string;
  readonly args: ReadonlyArray<ShellWord>;
  readonly assigns: ReadonlyArray<string>;
  readonly redirects: ReadonlyArray<{ readonly operator: string; readonly target: ShellWord }>;
  /** Commands whose output reaches this one through a pipe. */
  readonly upstream: ReadonlyArray<ShellInvocation>;
  /** Commands run inside this one's arguments, such as `$(cat file)`. */
  readonly substitutions: ReadonlyArray<ShellInvocation>;
  readonly hasInlineInput: boolean;
  /** Null after `cd` to a place the parser cannot know. */
  readonly cwd: string | null;
  /** The wrapper that starts this command, such as `sudo` or `xargs`. */
  readonly via: string | null;
  readonly text: string;
}

export type ShellScript =
  | { readonly kind: "parsed"; readonly invocations: ReadonlyArray<ShellInvocation> }
  | { readonly kind: "unreadable"; readonly reason: string };

export interface ShellContext {
  readonly cwd: string;
  readonly home: string;
}

interface WalkState {
  readonly vars: ShellVariables;
  readonly home: string;
  cwd: string | null;
  depth: number;
  readonly found: ShellInvocation[];
}

class UnreadableShell extends Error {}

const MAX_DEPTH = 6;
const MAX_COMMAND_LENGTH = 100_000;
const SHELLS: ReadonlySet<string> = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash"]);

/** Wrappers that run the rest of their arguments, with their options that take a value. */
const WRAPPERS: ReadonlyMap<string, RegExp | null> = new Map([
  ["sudo", /^-[ugpCThRDr]$|^--(?:user|group|prompt|chdir|host|role|chroot)$/],
  ["doas", /^-[uC]$/],
  ["env", /^-[uCS]$|^--(?:unset|chdir|split-string)$/],
  ["nohup", null],
  ["command", null],
  ["builtin", null],
  ["exec", /^-a$/],
  ["nice", /^-n$/],
  ["ionice", /^-[cnp]$/],
  ["setsid", null],
  ["stdbuf", /^-[ioe]$/],
  ["timeout", /^-[ks]$|^--(?:kill-after|signal)$/],
  ["time", /^-[fo]$/],
  ["busybox", null],
  ["xargs", /^-[aEIiLnPsdR]$|^--(?:arg-file|delimiter|max-args|max-procs|replace)$/],
]);

const baseName = (program: string) => {
  const base = program.split(/[\\/]/).at(-1) ?? program;
  return base.replace(/\.exe$/i, "");
};

const parseScript = (source: string) => {
  if (source.length > MAX_COMMAND_LENGTH) throw new UnreadableShell("The command is too long.");
  const script = parse(source);
  if (script.errors?.length)
    throw new UnreadableShell(`The shell syntax is unclear: ${script.errors[0]?.message}.`);
  return script;
};

const walkSource = (source: string, state: WalkState): ReadonlyArray<ShellInvocation> => {
  if (state.depth >= MAX_DEPTH) throw new UnreadableShell("The command nests too many shells.");
  const start = state.found.length;
  state.depth += 1;
  walk(parseScript(source), state, []);
  state.depth -= 1;
  return state.found.slice(start);
};

/** Runs `body` with its own directory and variables, as a subshell has. */
const isolated = <A>(state: WalkState, body: (inner: WalkState) => A): A =>
  body({ ...state, vars: new Map(state.vars) });

const substitutionsIn = (node: SyntaxNode, state: WalkState): ReadonlyArray<ShellInvocation> => {
  const start = state.found.length;
  const visit = (child: SyntaxNode) => {
    if (child.type === "CommandExpansion" || child.type === "ProcessSubstitution") {
      const { script } = child;
      if (!script || script.errors?.length)
        throw new UnreadableShell("A command substitution could not be read.");
      isolated(state, (inner) => walk(script, inner, []));
      return;
    }
    forEachChild(child, visit);
  };
  visit(node);
  return state.found.slice(start);
};

const skipOptions = (args: ReadonlyArray<ShellWord>, takesValue: RegExp | null) => {
  let index = 0;
  while (index < args.length && args[index]!.value.startsWith("-")) {
    const option = args[index]!.value;
    index += takesValue?.test(option) ? 2 : 1;
    if (option === "--") break;
  }
  return index;
};

const shellScriptArg = (args: ReadonlyArray<ShellWord>): ShellWord | null => {
  const flag = args.findIndex(({ value }) => /^-[a-z]*c[a-z]*$/i.test(value));
  return flag === -1 ? null : (args[flag + 1] ?? null);
};

type Draft = Omit<ShellInvocation, "name" | "text"> & { readonly nameKnown: boolean };

const record = (draft: Draft, state: WalkState): ShellInvocation => {
  const { nameKnown, ...rest } = draft;
  const name = nameKnown ? baseName(draft.program) : null;
  const invocation: ShellInvocation = {
    ...rest,
    name,
    text: [name ?? draft.program, ...draft.args.map(({ value }) => value)].join(" "),
  };
  state.found.push(invocation);
  unwrap(invocation, state);
  return invocation;
};

const runWords = (
  words: ReadonlyArray<ShellWord>,
  parent: ShellInvocation,
  state: WalkState,
): void => {
  const [program, ...args] = words;
  if (!program) return;
  record(
    {
      ...parent,
      program: program.value,
      nameKnown: !program.dynamic,
      args,
      via: parent.name,
    },
    state,
  );
};

const unwrapFind = (invocation: ShellInvocation, state: WalkState) => {
  const { args } = invocation;
  for (let index = 0; index < args.length; index += 1) {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(args[index]!.value)) continue;
    const end = args.findIndex(({ value }, at) => at > index && (value === ";" || value === "+"));
    const roots = args.filter(({ value }, at) => at < index && !value.startsWith("-")).slice(0, 1);
    const words = args
      .slice(index + 1, end === -1 ? undefined : end)
      .flatMap((word) => (word.value.includes("{}") ? roots : [word]));
    runWords(words, invocation, state);
  }
};

const unwrap = (invocation: ShellInvocation, state: WalkState): void => {
  const { name, args } = invocation;
  if (name === null) return;
  if (name === "find") return unwrapFind(invocation, state);
  if (name === "eval") {
    if (args.some(({ dynamic }) => dynamic))
      throw new UnreadableShell("eval runs text that is only known at run time.");
    walkSource(args.map(({ value }) => value).join(" "), state);
    return;
  }
  if (SHELLS.has(name)) {
    const script = shellScriptArg(args);
    if (script) isolated(state, (inner) => walkSource(script.value, inner));
    return;
  }
  if (!WRAPPERS.has(name)) return;
  let rest = args.slice(skipOptions(args, WRAPPERS.get(name) ?? null));
  if (name === "timeout") rest = rest.slice(1);
  while (["env", "sudo", "doas"].includes(name) && /^\w+=/.test(rest[0]?.value ?? ""))
    rest = rest.slice(1);
  runWords(rest, invocation, state);
};

const changeDirectory = (invocation: ShellInvocation, state: WalkState) => {
  if (invocation.name === "popd") {
    state.cwd = null;
    return;
  }
  if (invocation.name !== "cd" && invocation.name !== "pushd") return;
  const target = invocation.args.find(({ value }) => value === "-" || !value.startsWith("-"));
  if (target?.dynamic || target?.glob || target?.value === "-") state.cwd = null;
  else if (!target) state.cwd = state.home;
  else if (state.cwd !== null) state.cwd = path.resolve(state.cwd, target.value);
  else if (path.isAbsolute(target.value)) state.cwd = target.value;
  if (state.cwd === null) state.vars.delete("PWD");
  else state.vars.set("PWD", state.cwd);
};

const walkCommand = (
  node: Command,
  state: WalkState,
  upstream: ReadonlyArray<ShellInvocation>,
): void => {
  const substitutions = substitutionsIn(node, state);
  const { vars } = state;
  const assigned = node.prefix.flatMap((entry) => (entry.type === "Assignment" ? [entry] : []));
  for (const { name, value, append } of node.name ? [] : assigned) {
    const word = value.type === "Word" && !append ? resolveWord(value, vars) : null;
    if (word && !word.dynamic) vars.set(name, word.value);
    else vars.delete(name);
  }
  const redirects = node.redirects.flatMap((entry) =>
    entry.type === "Redirect" && entry.target
      ? [{ operator: entry.operator, target: resolveWord(entry.target, vars) }]
      : [],
  );
  const program = node.name ? resolveWord(node.name, vars) : literalWord("");
  const invocation = record(
    {
      program: program.value,
      nameKnown: !program.dynamic,
      args: node.args.map((arg) =>
        arg.type === "Word" ? resolveWord(arg, vars) : literalWord(arg.text),
      ),
      assigns: assigned.map(({ name }) => name),
      redirects,
      upstream,
      substitutions,
      hasInlineInput: node.redirects.some(({ type }) => type !== "Redirect"),
      cwd: state.cwd,
      via: null,
    },
    state,
  );
  if (["export", "read", "local", "declare", "readonly", "unset"].includes(invocation.name ?? ""))
    for (const { value } of invocation.args) vars.delete(value.split("=")[0]!);
  changeDirectory(invocation, state);
};

const walk = (
  node: SyntaxNode,
  state: WalkState,
  upstream: ReadonlyArray<ShellInvocation>,
): void => {
  if (node.type === "Command") return walkCommand(node, state, upstream);
  if (node.type === "Pipeline") {
    let feeding = upstream;
    for (const command of node.commands) {
      const start = state.found.length;
      isolated(state, (inner) => walk(command, inner, feeding));
      feeding = [...feeding, ...state.found.slice(start)];
    }
    return;
  }
  if (node.type === "Subshell") {
    isolated(state, (inner) => walk(node.body, inner, upstream));
    return;
  }
  if (node.type === "Redirected") {
    const invocation = node.redirects.flatMap((entry) =>
      entry.type === "Redirect" && entry.target
        ? [{ operator: entry.operator, target: resolveWord(entry.target, state.vars) }]
        : [],
    );
    if (invocation.length > 0)
      record(
        {
          program: "",
          nameKnown: true,
          args: [],
          assigns: [],
          redirects: invocation,
          upstream: [],
          substitutions: [],
          hasInlineInput: false,
          cwd: state.cwd,
          via: null,
        },
        state,
      );
  }
  if (node.type === "For" || node.type === "Select") state.vars.delete(node.name.value);
  if (node.type === "Word" || node.type === "Assignment") {
    substitutionsIn(node, state);
    return;
  }
  forEachChild(node, (child) => walk(child, state, upstream));
};

/** Lists every command a shell line runs, including those inside wrappers and substitutions. */
export const readShellScript = (source: string, context: ShellContext): ShellScript => {
  const state: WalkState = {
    vars: new Map([
      ["HOME", context.home],
      ["PWD", context.cwd],
    ]),
    home: context.home,
    cwd: context.cwd,
    depth: 0,
    found: [],
  };
  try {
    return { kind: "parsed", invocations: walkSource(source, state) };
  } catch (error) {
    if (error instanceof UnreadableShell) return { kind: "unreadable", reason: error.message };
    throw error;
  }
};
