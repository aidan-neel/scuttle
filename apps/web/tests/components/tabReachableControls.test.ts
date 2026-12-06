import { describe, expect, test } from "bun:test";
import { Glob } from "bun";

// macOS WebKit with Full Keyboard Access off (AppleKeyboardUIMode=0) leaves a <button>, <a href>
// or <Link> out of the Tab order unless it carries an explicit tabindex. Every raw control in
// apps/web/src must state one: 0 for a standalone control, -1 for one that is intentionally not a
// Tab stop.

const SRC = new URL("../../src/", import.meta.url).pathname;
const OPENING_TAG = /<(button|a|Link)(?=[\s/>])/g;

type Control = { readonly file: string; readonly line: number; readonly tag: string };

const tagEnd = (source: string, start: number, file: string) => {
  let depth = 0;
  let quote: string | null = null;
  for (let index = start; index < source.length; index++) {
    const char = source[index];
    if (quote !== null) {
      if (char === quote) quote = null;
      continue;
    }

    const opensString = char === '"' || (depth > 0 && (char === "'" || char === "`"));
    if (opensString) quote = char;
    else if (char === "{") depth++;
    else if (char === "}") depth--;
    else if (char === ">" && depth === 0) return index + 1;
  }

  throw new Error(`Could not find the end of the tag at offset ${start} in ${file}.`);
};

const untabbedControls = async (): Promise<Control[]> => {
  const controls: Control[] = [];
  for (const file of new Glob("**/*.tsx").scanSync(SRC)) {
    const source = await Bun.file(`${SRC}${file}`).text();
    for (const match of source.matchAll(OPENING_TAG)) {
      const tag = match[1] ?? "";
      const opening = source.slice(match.index, tagEnd(source, match.index, file));
      if (opening.includes("tabIndex")) continue;
      if (tag === "a" && !/\shref=/.test(opening)) continue;

      const line = source.slice(0, match.index).split("\n").length;
      controls.push({ file, line, tag });
    }
  }

  return controls;
};

// Composite items whose tabindex a library sets. An explicit tabIndex here would fight it.
const MANAGED = new Map<string, number>([
  // react-day-picker hands each day button its roving tabIndex through the spread props.
  ["components/ui/Calendar.tsx", 1],
  // Base UI's RadioGroup roves tabIndex across Radio.Root, which renders this button.
  ["components/thread/RewindDialog.tsx", 1],
  // Answer options are picked with their digit shortcuts while focus stays in the question card.
  ["components/thread/QuestionOptionRow.tsx", 1],
]);

// Files that other open pull requests are fixing. The count may only go down.
const IN_FLIGHT = new Map<string, number>([
  ["components/shell/Sidebar.tsx", 4],
  ["components/shell/SettledButton.tsx", 2],
  ["components/thread/ThreadTurnList.tsx", 1],
]);

const controls = await untabbedControls();
const counts = new Map<string, number>();
for (const { file } of controls) counts.set(file, (counts.get(file) ?? 0) + 1);

describe("raw controls in apps/web/src", () => {
  test("every <button>, <a href> and <Link> outside the allow-lists sets tabIndex", () => {
    const unexpected = controls
      .filter(({ file }) => !MANAGED.has(file) && !IN_FLIGHT.has(file))
      .map(({ file, line, tag }) => `${file}:${line} <${tag}>`);

    expect(unexpected).toEqual([]);
  });

  test("each library-managed entry still has exactly its listed count", () => {
    const actual = [...MANAGED.keys()].map((file) => [file, counts.get(file) ?? 0]);

    expect(actual).toEqual([...MANAGED]);
  });

  test("files fixed by other pull requests never gain an untabbed control", () => {
    for (const [file, limit] of IN_FLIGHT) {
      expect(counts.get(file) ?? 0).toBeLessThanOrEqual(limit);
    }
  });

  test("the scanner reads a multi-line tag to its end and fails on an unterminated one", () => {
    const source = '<button\n  type="button"\n  onClick={() => a > b}\n>';

    expect(tagEnd(source, 0, "x.tsx")).toBe(source.length);
    expect(() => tagEnd("<button onClick={() => {", 0, "x.tsx")).toThrow("x.tsx");
  });
});
