import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface RustSource {
  readonly path: string;
  readonly source: string;
}

export interface Violation {
  readonly path: string;
  readonly line: number;
  readonly rule: "sync-command" | "navigation-open" | "page-load-zoom" | "css-app-region";
  readonly message: string;
}

interface Span {
  readonly start: number;
  readonly end: number;
}

const DEFAULT_DIR = "apps/desktop/src-tauri/src";
const DEFAULT_WEB_SRC_DIR = "apps/web/src";

// Sync commands run on the main thread inside WebView2's IPC callback. Each of these re-enters
// the event loop, opens a window, shells out, or touches the disk, which deadlocks or stalls it.
const MAIN_THREAD_HAZARDS: readonly (readonly [RegExp, string])[] = [
  [/\bWebviewWindowBuilder\b/, "WebviewWindowBuilder"],
  [/\bopen_in_browser\s*\(/, "open_in_browser"],
  [/\bopen_url\s*\(/, "open_url"],
  [/\bset_hud\s*\(/, "set_hud"],
  [/\bset_shortcut\s*\(/, "set_shortcut"],
  [/\bset_zoom\s*\(/, "set_zoom"],
  [/\bzoom\s*\.\s*step\s*\(/, "Zoom::step (calls set_zoom)"],
  [
    /\bwindow\s*\.\s*(?:start_dragging|minimize|maximize|unmaximize|close)\s*\(/,
    "a Win32 window state call",
  ],
  [/\bwindow_state\s*\(/, "window_state"],
  [/\blog\s*\.\s*(?:error|warn|info|log)\s*\(/, "the desktop log"],
  [/\bfs::/, "fs::"],
];
const CSS_APP_REGION = /(?:^|[\s;{])(?:-webkit-)?app-region\s*:/gm;
const BROWSER_OPEN = /\bopen_in_browser\s*\(|\bopen_url\s*\(/g;
const DETACHED_CALL = /\b(?:spawn_blocking|spawn)\s*\(/g;
const COMMAND_ATTRIBUTE = /#\[tauri::command\b[^\]]*\]/g;
const COMMAND_SIGNATURE =
  /^\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(async\s+)?fn\s+([A-Za-z_]\w*)/;

const blank = (text: string) => text.replace(/[^\n]/g, " ");

const quotedEnd = (source: string, from: number, quote: string): number => {
  let index = from;
  while (index < source.length && source[index] !== quote) {
    index += source[index] === "\\" ? 2 : 1;
  }

  return Math.min(index, source.length - 1);
};

const blockCommentEnd = (source: string, from: number): number => {
  let depth = 1;
  let index = from + 2;
  while (index < source.length && depth > 0) {
    const pair = source.slice(index, index + 2);
    if (pair === "/*") depth += 1;
    if (pair === "*/") depth -= 1;
    index += pair === "/*" || pair === "*/" ? 2 : 1;
  }

  return index;
};

const RAW_STRING = /^b?r(#*)"/;
const CHAR_LITERAL = /^'(?:\\(?:u\{[0-9A-Fa-f]+\}|x[0-9A-Fa-f]{2}|.)|[^\\'\n])'/;

/** Blanks comments and the contents of string and char literals, keeping offsets and lines. */
export const maskRust = (source: string): string => {
  let out = "";
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index, index + 64);
    const previous = index === 0 ? "" : (source[index - 1] ?? "");
    const startsToken = !/\w/.test(previous);
    const raw = startsToken ? RAW_STRING.exec(rest) : null;
    const char = CHAR_LITERAL.exec(rest);
    let end: number;
    if (rest.startsWith("//")) {
      const newline = source.indexOf("\n", index);
      end = newline === -1 ? source.length : newline;
      out += blank(source.slice(index, end));
    } else if (rest.startsWith("/*")) {
      end = blockCommentEnd(source, index);
      out += blank(source.slice(index, end));
    } else if (raw !== null) {
      const closing = `"${raw[1]}`;
      const close = source.indexOf(closing, index + raw[0].length);
      const contentEnd = close === -1 ? source.length : close;
      end = close === -1 ? source.length : close + closing.length;
      out += raw[0] + blank(source.slice(index + raw[0].length, contentEnd));
      out += source.slice(contentEnd, end);
    } else if (source[index] === '"') {
      end = quotedEnd(source, index + 1, '"') + 1;
      out += `"${blank(source.slice(index + 1, end - 1))}"`;
    } else if (char !== null) {
      end = index + char[0].length;
      out += `'${blank(char[0].slice(1, -1))}'`;
    } else {
      end = index + 1;
      out += source[index];
    }
    index = end;
  }

  return out;
};

const OPENERS: Readonly<Record<string, string>> = { "(": ")", "{": "}", "[": "]" };

/** Returns the span from the opener at `open` to its matching closer, inclusive. */
const balanced = (masked: string, open: number): Span | null => {
  const closer = OPENERS[masked[open] ?? ""];
  if (closer === undefined) return null;

  let depth = 0;
  for (let index = open; index < masked.length; index += 1) {
    if (masked[index] === masked[open]) depth += 1;
    if (masked[index] === closer) depth -= 1;
    if (depth === 0) return { start: open, end: index + 1 };
  }

  return null;
};

const lineAt = (source: string, offset: number) => source.slice(0, offset).split("\n").length;

const callArguments = (masked: string, method: string): Span[] =>
  [...masked.matchAll(new RegExp(`\\.\\s*${method}\\s*\\(`, "g"))].flatMap((match) => {
    const span = balanced(masked, match.index + match[0].length - 1);

    return span === null ? [] : [span];
  });

const syncCommandViolations = (path: string, masked: string): Violation[] =>
  [...masked.matchAll(COMMAND_ATTRIBUTE)].flatMap((attribute) => {
    const after = attribute.index + attribute[0].length;
    const signature = COMMAND_SIGNATURE.exec(masked.slice(after));
    if (signature === null || signature[1] !== undefined) return [];

    const params = masked.indexOf("(", after + signature[0].length);
    const paramSpan = balanced(masked, params);
    const bodyOpen = paramSpan === null ? -1 : masked.indexOf("{", paramSpan.end);
    const body = bodyOpen === -1 ? null : balanced(masked, bodyOpen);
    if (body === null) return [];

    const text = masked.slice(body.start, body.end);
    const name = signature[2] ?? "command";

    return MAIN_THREAD_HAZARDS.filter(([pattern]) => pattern.test(text)).map(([, hazard]) => ({
      path,
      line: lineAt(masked, after + signature[0].length),
      rule: "sync-command" as const,
      message: `\`${name}\` is a sync #[tauri::command] that calls ${hazard}. Sync commands run on the main thread inside WebView2's IPC callback, so this can deadlock or stall the UI. Make it \`async\`.`,
    }));
  });

const navigationViolations = (path: string, masked: string): Violation[] =>
  ["on_navigation", "on_new_window"].flatMap((method) =>
    callArguments(masked, method).flatMap((span) => {
      const handler = masked.slice(span.start, span.end);
      const detached = [...handler.matchAll(DETACHED_CALL)].flatMap((call) => {
        const inner = balanced(handler, call.index + call[0].length - 1);

        return inner === null ? [] : [inner];
      });
      const inDetached = (offset: number) =>
        detached.some((inner) => offset > inner.start && offset < inner.end);

      return [...handler.matchAll(BROWSER_OPEN)]
        .filter((open) => !inDetached(open.index))
        .map((open) => ({
          path,
          line: lineAt(masked, span.start + open.index),
          rule: "navigation-open" as const,
          message: `\`${method}\` opens the browser inline. ShellExecuteExW can block for seconds inside the WebView2 callback, so move it into \`spawn_blocking\`.`,
        }));
    }),
  );

const pageLoadViolations = (path: string, masked: string): Violation[] =>
  callArguments(masked, "on_page_load")
    .filter((span) => {
      const handler = masked.slice(span.start, span.end);

      return /\bset_zoom\s*\(/.test(handler) && !/\bPageLoadEvent::Finished\b/.test(handler);
    })
    .map((span) => ({
      path,
      line: lineAt(masked, span.start),
      rule: "page-load-zoom" as const,
      message:
        "`on_page_load` calls set_zoom on every load event. Return early unless the event is `PageLoadEvent::Finished`, or WebView2 re-enters the zoom while the page is still starting.",
    }));

export const findViolations = (files: readonly RustSource[]): Violation[] =>
  files.flatMap(({ path, source }) => {
    const masked = maskRust(source);

    return [
      ...syncCommandViolations(path, masked),
      ...navigationViolations(path, masked),
      ...pageLoadViolations(path, masked),
    ];
  });

export const findCssViolations = (files: readonly RustSource[]): Violation[] =>
  files.flatMap(({ path, source }) => {
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, (match) => blank(match));

    return [...stripped.matchAll(CSS_APP_REGION)].map((match) => ({
      path,
      line: lineAt(stripped, match.index),
      rule: "css-app-region" as const,
      message:
        "CSS `app-region` activates WebView2's non-client region hit-testing on Windows, which conflicts with bridge.js `start_window_drag` and stalls animated headers. Remove it and rely on `.desktop-drag`.",
    }));
  });

const readSources = (dir: string, extension: string): RustSource[] =>
  NodeFS.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => NodePath.join(entry.parentPath, entry.name))
    .toSorted()
    .map((path) => ({ path, source: NodeFS.readFileSync(path, "utf8") }));

if (import.meta.main) {
  const dir = process.argv[2] ?? DEFAULT_DIR;
  if (!NodeFS.existsSync(dir)) {
    console.error(`error: ${dir} does not exist. Pass the Tauri src folder as the first argument.`);
    process.exit(2);
  }

  const files = readSources(dir, ".rs");
  const cssFiles =
    process.argv[2] === undefined && NodeFS.existsSync(DEFAULT_WEB_SRC_DIR)
      ? readSources(DEFAULT_WEB_SRC_DIR, ".css")
      : [];
  const violations = [...findViolations(files), ...findCssViolations(cssFiles)];
  for (const violation of violations) {
    console.error(`${violation.path}:${violation.line}: [${violation.rule}] ${violation.message}`);
  }

  if (violations.length > 0) {
    console.error(`\ntauri safety: ${violations.length} violation(s) in ${dir}`);
    process.exit(1);
  }

  console.log(`tauri safety ok (${files.length} rust, ${cssFiles.length} css files)`);
}
