import { expect, test } from "bun:test";
import { toAsciiScript } from "../../vite/asciiScriptsPlugin.ts";

const run = (code: string): unknown => new Function(`return ${code}`)();

test.each([
  ['"Loading…"', "Loading…"],
  ["`a — ${1} ☝️`", "a — 1 ☝️"],
  ['"\\\\…"', "\\…"],
  ['"\\…"', "…"],
  ['({ "ключ": 1, é: 2 })', { ключ: 1, é: 2 }],
])("%s keeps its meaning in ASCII", (code, value) => {
  const ascii = toAsciiScript(code);

  expect(ascii).not.toMatch(/[^\0-\x7F]/);
  expect(run(ascii)).toEqual(value);
});

test("regular expressions match the same text", () => {
  const ascii = toAsciiScript("[/^…[–—]$/u, /^[😀-😎]$/u, /^\\\\…$/]");
  const [dash, emoji, slash] = run(ascii) as RegExp[];

  expect(dash?.test("…—")).toBe(true);
  expect(emoji?.test("😃")).toBe(true);
  expect(emoji?.test("a")).toBe(false);
  expect(slash?.test("\\…")).toBe(true);
});

test("ASCII code is left as it is", () => {
  const code = String.raw`const a = "\n\u2026"; // done`;

  expect(toAsciiScript(code)).toBe(code);
});
