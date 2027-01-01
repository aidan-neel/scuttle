import type { DoubleQuotedChild, Word, WordPart } from "unbash";

export interface ShellWord {
  /** The word with known variables filled in and unknown expansions left as written. */
  readonly value: string;
  /** The word as it reads when every unknown expansion is empty. */
  readonly whenEmpty: string;
  readonly dynamic: boolean;
  /** An unquoted `*` or `?` that the shell expands. */
  readonly glob: boolean;
  readonly variables: ReadonlyArray<string>;
}

export type ShellVariables = Map<string, string>;

const combine = (parts: ReadonlyArray<ShellWord>): ShellWord => ({
  value: parts.map((part) => part.value).join(""),
  whenEmpty: parts.map((part) => part.whenEmpty).join(""),
  dynamic: parts.some((part) => part.dynamic),
  glob: parts.some((part) => part.glob),
  variables: parts.flatMap((part) => part.variables),
});

export const literalWord = (value: string, glob = false): ShellWord => ({
  value,
  whenEmpty: value,
  dynamic: false,
  glob,
  variables: [],
});

const unknownWord = (
  text: string,
  variables: ReadonlyArray<string> = [],
  whenEmpty = "",
): ShellWord => ({ value: text, whenEmpty, dynamic: true, glob: false, variables });

const resolveVariable = (name: string, text: string, vars: ShellVariables): ShellWord => {
  const known = vars.get(name);
  return known === undefined
    ? unknownWord(text, [name])
    : { ...literalWord(known), variables: [name] };
};

const resolvePart = (part: WordPart | DoubleQuotedChild, vars: ShellVariables): ShellWord => {
  switch (part.type) {
    case "Literal":
    case "SingleQuoted":
    case "AnsiCQuoted":
      return literalWord(part.value);
    case "Glob":
      return literalWord(part.value, true);
    case "ExtendedGlob":
    case "BraceExpansion":
      return { ...unknownWord(part.text, [], part.text), glob: true };
    case "DoubleQuoted":
    case "LocaleString":
      return combine(part.parts.map((child) => resolvePart(child, vars)));
    case "SimpleExpansion":
      return resolveVariable(part.text.replace(/^\$/, ""), part.text, vars);
    case "ParameterExpansion": {
      const { operation, parameter } = part;
      if (part.prefix || part.index) return unknownWord(part.text, [parameter]);
      if (!operation) return resolveVariable(parameter, part.text, vars);
      if (operation.type !== "Default" || vars.has(parameter))
        return unknownWord(part.text, [parameter]);
      // `${X:?}` stops the command instead of expanding to nothing.
      if (operation.operator.endsWith("?")) return unknownWord(part.text, [parameter], part.text);
      return unknownWord(
        part.text,
        [parameter],
        operation.operator.endsWith("+") ? "" : resolveWord(operation.operand, vars).whenEmpty,
      );
    }
    case "CommandExpansion":
    case "ArithmeticExpansion":
    case "ProcessSubstitution":
      return unknownWord(part.text);
  }
};

const expandHome = (word: Word, resolved: ShellWord, vars: ShellVariables): ShellWord => {
  const home = vars.get("HOME");
  if (home === undefined || !/^~(?:\/|$)/.test(word.text)) return resolved;
  return {
    ...resolved,
    value: home + resolved.value.slice(1),
    whenEmpty: home + resolved.whenEmpty.slice(1),
  };
};

export const resolveWord = (word: Word, vars: ShellVariables): ShellWord =>
  expandHome(
    word,
    word.parts
      ? combine(word.parts.map((part) => resolvePart(part, vars)))
      : literalWord(word.value),
    vars,
  );
