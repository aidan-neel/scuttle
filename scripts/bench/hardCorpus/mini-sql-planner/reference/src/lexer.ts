export class SqlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SqlError";
  }
}

export type Token =
  | { readonly kind: "word"; readonly value: string; readonly upper: string }
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "symbol"; readonly value: string }
  | { readonly kind: "end" };

const SYMBOLS = [
  "<>",
  "!=",
  "<=",
  ">=",
  "(",
  ")",
  ",",
  ".",
  "*",
  "+",
  "-",
  "/",
  "%",
  "=",
  "<",
  ">",
  ";",
];

export const tokenize = (sql: string): ReadonlyArray<Token> => {
  const tokens: Token[] = [];
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i += 1;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j]!)) j += 1;
      const word = sql.slice(i, j);
      tokens.push({ kind: "word", value: word.toLowerCase(), upper: word.toUpperCase() });
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < sql.length && /[0-9]/.test(sql[j]!)) j += 1;
      if (sql[j] === "." && /[0-9]/.test(sql[j + 1] ?? "")) {
        j += 1;
        while (j < sql.length && /[0-9]/.test(sql[j]!)) j += 1;
      }
      tokens.push({ kind: "number", value: Number(sql.slice(i, j)) });
      i = j;
      continue;
    }
    if (ch === "'") {
      let value = "";
      let j = i + 1;
      for (;;) {
        if (j >= sql.length) throw new SqlError("unterminated string literal");
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            value += "'";
            j += 2;
            continue;
          }
          break;
        }
        value += sql[j];
        j += 1;
      }
      tokens.push({ kind: "string", value });
      i = j + 1;
      continue;
    }
    const symbol = SYMBOLS.find((s) => sql.startsWith(s, i));
    if (!symbol) throw new SqlError(`unexpected character "${ch}" at ${i}`);
    tokens.push({ kind: "symbol", value: symbol });
    i += symbol.length;
  }
  tokens.push({ kind: "end" });
  return tokens;
};
