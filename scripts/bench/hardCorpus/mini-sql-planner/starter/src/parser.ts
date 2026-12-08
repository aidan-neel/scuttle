import type { BinaryOp, Expr, JoinClause, OrderItem, Select, TableRef } from "./ast.ts";
import { SqlError, type Token, tokenize } from "./lexer.ts";

const RESERVED = new Set([
  "select",
  "distinct",
  "from",
  "where",
  "group",
  "by",
  "having",
  "order",
  "limit",
  "offset",
  "join",
  "inner",
  "left",
  "outer",
  "on",
  "as",
  "and",
  "or",
  "not",
  "is",
  "null",
  "in",
  "exists",
  "asc",
  "desc",
  "nulls",
  "first",
  "last",
  "true",
  "false",
]);

const COMPARISONS: ReadonlyArray<BinaryOp> = ["=", "<>", "<=", ">=", "<", ">"];

class Parser {
  readonly #tokens: ReadonlyArray<Token>;
  #at = 0;

  constructor(sql: string) {
    this.#tokens = tokenize(sql);
  }

  get #peek(): Token {
    return this.#tokens[this.#at]!;
  }

  #isWord(word: string, offset = 0): boolean {
    const token = this.#tokens[this.#at + offset];
    return token?.kind === "word" && token.value === word;
  }

  #isSymbol(symbol: string): boolean {
    return this.#peek.kind === "symbol" && (this.#peek as { value: string }).value === symbol;
  }

  #acceptWord(word: string): boolean {
    if (!this.#isWord(word)) return false;
    this.#at += 1;
    return true;
  }

  #acceptSymbol(symbol: string): boolean {
    if (!this.#isSymbol(symbol)) return false;
    this.#at += 1;
    return true;
  }

  #expectWord(word: string): void {
    if (!this.#acceptWord(word))
      throw new SqlError(`expected ${word.toUpperCase()} ${this.#where()}`);
  }

  #expectSymbol(symbol: string): void {
    if (!this.#acceptSymbol(symbol)) throw new SqlError(`expected "${symbol}" ${this.#where()}`);
  }

  #where(): string {
    const token = this.#peek;
    return token.kind === "end"
      ? "at end of input"
      : `near ${JSON.stringify("value" in token ? token.value : "")}`;
  }

  #identifier(): string {
    const token = this.#peek;
    if (token.kind !== "word" || RESERVED.has(token.value))
      throw new SqlError(`expected an identifier ${this.#where()}`);
    this.#at += 1;
    return token.value;
  }

  #integer(clause: string): number {
    const token = this.#peek;
    if (token.kind !== "number" || !Number.isInteger(token.value))
      throw new SqlError(`${clause} needs a non-negative integer`);
    this.#at += 1;
    return token.value;
  }

  parseStatement(): Select {
    const select = this.parseSelect();
    this.#acceptSymbol(";");
    if (this.#peek.kind !== "end") throw new SqlError(`unexpected input ${this.#where()}`);
    return select;
  }

  parseSelect(): Select {
    this.#expectWord("select");
    const distinct = this.#acceptWord("distinct");
    let items: Select["items"];
    if (this.#acceptSymbol("*")) items = "*";
    else {
      const list: Array<{ expr: Expr; alias: string | null }> = [];
      do {
        const expr = this.#expr();
        const alias = this.#acceptWord("as")
          ? this.#identifier()
          : this.#peek.kind === "word" && !RESERVED.has(this.#peek.value)
            ? this.#identifier()
            : null;
        list.push({ expr, alias });
      } while (this.#acceptSymbol(","));
      items = list;
    }
    const from = this.#acceptWord("from") ? this.#tableRef() : null;
    const joins: JoinClause[] = [];
    while (from) {
      let kind: JoinClause["kind"];
      if (this.#isWord("join") || this.#isWord("inner")) kind = "inner";
      else if (this.#isWord("left")) kind = "left";
      else break;
      this.#acceptWord("inner");
      if (this.#acceptWord("left")) this.#acceptWord("outer");
      this.#expectWord("join");
      const ref = this.#tableRef();
      this.#expectWord("on");
      joins.push({ ...ref, kind, on: this.#expr() });
    }
    const where = this.#acceptWord("where") ? this.#expr() : null;
    const groupBy: Expr[] = [];
    if (this.#acceptWord("group")) {
      this.#expectWord("by");
      do groupBy.push(this.#expr());
      while (this.#acceptSymbol(","));
    }
    const having = this.#acceptWord("having") ? this.#expr() : null;
    const orderBy: OrderItem[] = [];
    if (this.#acceptWord("order")) {
      this.#expectWord("by");
      do orderBy.push(this.#orderItem());
      while (this.#acceptSymbol(","));
    }
    const limit = this.#acceptWord("limit") ? this.#integer("LIMIT") : null;
    const offset = this.#acceptWord("offset") ? this.#integer("OFFSET") : null;
    return { distinct, items, from, joins, where, groupBy, having, orderBy, limit, offset };
  }

  #tableRef(): TableRef {
    const table = this.#identifier();
    if (this.#acceptWord("as")) return { table, alias: this.#identifier() };
    const token = this.#peek;
    if (token.kind === "word" && !RESERVED.has(token.value))
      return { table, alias: this.#identifier() };
    return { table, alias: table };
  }

  #orderItem(): OrderItem {
    const expr = this.#expr();
    const desc = this.#acceptWord("desc") ? true : (this.#acceptWord("asc"), false);
    let nulls: OrderItem["nulls"] = null;
    if (this.#acceptWord("nulls")) {
      if (this.#acceptWord("first")) nulls = "first";
      else {
        this.#expectWord("last");
        nulls = "last";
      }
    }
    return { expr, desc, nulls };
  }

  #expr(): Expr {
    return this.#or();
  }

  #or(): Expr {
    let left = this.#and();
    while (this.#acceptWord("or")) left = { kind: "binary", op: "or", left, right: this.#and() };
    return left;
  }

  #and(): Expr {
    let left = this.#not();
    while (this.#acceptWord("and")) left = { kind: "binary", op: "and", left, right: this.#not() };
    return left;
  }

  #not(): Expr {
    if (this.#acceptWord("not")) return { kind: "unary", op: "not", operand: this.#not() };
    return this.#comparison();
  }

  #comparison(): Expr {
    const left = this.#additive();
    if (this.#acceptWord("is")) {
      const negated = this.#acceptWord("not");
      if (this.#acceptWord("null")) return { kind: "isNull", negated, operand: left };
      this.#expectWord("distinct");
      this.#expectWord("from");
      return { kind: "isDistinct", negated, left, right: this.#additive() };
    }
    const negatedIn = this.#isWord("not") && this.#isWord("in", 1);
    if (negatedIn) this.#at += 1;
    if (this.#acceptWord("in")) {
      this.#expectSymbol("(");
      if (this.#isWord("select")) {
        const query = this.parseSelect();
        this.#expectSymbol(")");
        return { kind: "inQuery", negated: negatedIn, operand: left, query };
      }
      const items: Expr[] = [];
      do items.push(this.#expr());
      while (this.#acceptSymbol(","));
      this.#expectSymbol(")");
      return { kind: "inList", negated: negatedIn, operand: left, items };
    }
    for (const op of COMPARISONS) {
      if (this.#acceptSymbol(op)) return { kind: "binary", op, left, right: this.#additive() };
    }
    if (this.#acceptSymbol("!="))
      return { kind: "binary", op: "<>", left, right: this.#additive() };
    return left;
  }

  #additive(): Expr {
    let left = this.#multiplicative();
    for (;;) {
      if (this.#acceptSymbol("+"))
        left = { kind: "binary", op: "+", left, right: this.#multiplicative() };
      else if (this.#acceptSymbol("-"))
        left = { kind: "binary", op: "-", left, right: this.#multiplicative() };
      else return left;
    }
  }

  #multiplicative(): Expr {
    let left = this.#unary();
    for (;;) {
      const op = (["*", "/", "%"] as const).find((symbol) => this.#acceptSymbol(symbol));
      if (!op) return left;
      left = { kind: "binary", op, left, right: this.#unary() };
    }
  }

  #unary(): Expr {
    if (this.#acceptSymbol("-")) return { kind: "unary", op: "-", operand: this.#unary() };
    return this.#primary();
  }

  #primary(): Expr {
    const token = this.#peek;
    if (token.kind === "number" || token.kind === "string") {
      this.#at += 1;
      return { kind: "literal", value: token.value };
    }
    if (this.#acceptSymbol("(")) {
      if (this.#isWord("select")) {
        const query = this.parseSelect();
        this.#expectSymbol(")");
        return { kind: "scalar", query };
      }
      const inner = this.#expr();
      this.#expectSymbol(")");
      return inner;
    }
    if (this.#acceptWord("null")) return { kind: "literal", value: null };
    if (this.#acceptWord("true")) return { kind: "literal", value: true };
    if (this.#acceptWord("false")) return { kind: "literal", value: false };
    if (this.#acceptWord("exists")) {
      this.#expectSymbol("(");
      const query = this.parseSelect();
      this.#expectSymbol(")");
      return { kind: "exists", query };
    }
    const name = this.#identifier();
    if (this.#acceptSymbol("(")) return this.#call(name);
    if (this.#acceptSymbol(".")) return { kind: "column", table: name, name: this.#identifier() };
    return { kind: "column", table: null, name };
  }

  #call(name: string): Expr {
    if (this.#acceptSymbol("*")) {
      this.#expectSymbol(")");
      return { kind: "call", name, args: [], star: true, distinct: false };
    }
    const distinct = this.#acceptWord("distinct");
    const args: Expr[] = [];
    if (!this.#isSymbol(")")) {
      do args.push(this.#expr());
      while (this.#acceptSymbol(","));
    }
    this.#expectSymbol(")");
    return { kind: "call", name, args, star: false, distinct };
  }
}

export const parse = (sql: string): Select => new Parser(sql).parseStatement();
