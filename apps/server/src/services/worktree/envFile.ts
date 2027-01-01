export interface EnvEntry {
  readonly key: string;
  readonly value: string;
}

type Segment =
  | { readonly kind: "text"; readonly text: string }
  | ({ readonly kind: "entry" } & EnvEntry);

export interface EnvDocument {
  readonly entries: () => ReadonlyArray<EnvEntry>;
  /** Replaces values where `rewrite` returns a new one. Everything else keeps its exact bytes. */
  readonly rewrite: (rewrite: (entry: EnvEntry) => string) => string;
}

const ASSIGNMENT = /[ \t]*(?:export[ \t]+)?([A-Za-z_][\w.-]*)[ \t]*=[ \t]*/y;

const closingQuote = (text: string, from: number, quote: string): number => {
  for (let index = from; index < text.length; index += 1) {
    if (text[index] === "\\" && quote === '"') index += 1;
    else if (text[index] === quote) return index;
  }
  return -1;
};

const parseSegments = (text: string): ReadonlyArray<Segment> => {
  const segments: Segment[] = [];
  let pending = "";
  let at = 0;
  while (at < text.length) {
    ASSIGNMENT.lastIndex = at;
    const match = ASSIGNMENT.exec(text);
    if (match !== null) {
      pending += match[0];
      at += match[0].length;
      const first = text[at] ?? "";
      const quote = first !== "" && `"'\``.includes(first) ? first : "";
      const close = quote === "" ? -1 : closingQuote(text, at + 1, quote);
      const lineEnd = text.indexOf("\n", at);
      const line = text.slice(at, lineEnd < 0 ? text.length : lineEnd);
      const value =
        close < 0 ? line.replace(/(?:^|[ \t]+)#.*$/, "").trimEnd() : text.slice(at + 1, close);
      if (close >= 0) pending += quote;
      segments.push({ kind: "text", text: pending });
      segments.push({ kind: "entry", key: match[1] ?? "", value });
      pending = "";
      at = close < 0 ? at + value.length : close;
    }
    const next = text.indexOf("\n", at);
    const end = next < 0 ? text.length : next + 1;
    pending += text.slice(at, end);
    at = end;
  }
  segments.push({ kind: "text", text: pending });
  return segments;
};

export const parseEnv = (text: string): EnvDocument => {
  const segments = parseSegments(text);
  return {
    entries: () =>
      segments.flatMap((segment) =>
        segment.kind === "entry" ? [{ key: segment.key, value: segment.value }] : [],
      ),
    rewrite: (rewrite) =>
      segments
        .map((segment) =>
          segment.kind === "text"
            ? segment.text
            : rewrite({ key: segment.key, value: segment.value }),
        )
        .join(""),
  };
};

const ENV_FILE = /^(?:\.env.*|\.dev\.vars.*|.+\.env)$/;

export const isEnvFileName = (name: string): boolean => ENV_FILE.test(name);
