import type { Plugin } from "vite";

const NOT_ASCII = /(\\*)([^\0-\x7F])/g;

const escapeUnit = (unit: string) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`;

/** Spells every non-ASCII character as `\uXXXX`, which means the same in strings, regexes and names. */
export const toAsciiScript = (code: string): string =>
  code.replace(NOT_ASCII, (_match, slashes: string, unit: string) =>
    // A backslash already escaping the character would escape the new one instead.
    slashes.length % 2 === 0 ? slashes + escapeUnit(unit) : slashes.slice(1) + escapeUnit(unit),
  );

/**
 * Browsers keep a script's source in memory for as long as the page lives, at two bytes a
 * character once a single one falls outside Latin-1. One `…` doubles a whole chunk.
 */
export const asciiScriptsPlugin = (): Plugin => ({
  name: "scuttle-ascii-scripts",
  apply: "build",
  generateBundle: {
    order: "post",
    handler(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === "chunk") file.code = toAsciiScript(file.code);
      }
    },
  },
});
