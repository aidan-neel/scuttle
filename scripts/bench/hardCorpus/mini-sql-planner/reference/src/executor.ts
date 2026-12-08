import type { Value } from "./ast.ts";
import type { AggFn, BExpr, BoundQuery } from "./binder.ts";
import { SqlError } from "./lexer.ts";
import { type JoinTree, plan } from "./planner.ts";
import {
  arithmetic,
  compareValues,
  keyOfValues,
  logical,
  membership,
  type Row,
  sqlEquals,
  toNumber,
} from "./values.ts";

export type TableData = (table: string) => ReadonlyArray<Row>;

interface Group {
  readonly keys: ReadonlyArray<Value>;
  readonly aggs: ReadonlyArray<Value>;
}

interface Ctx {
  /** stack[0] is the current row, stack[d] the row of the query d scopes out. */
  readonly stack: ReadonlyArray<Row>;
  readonly group: Group | null;
}

interface SubResult {
  readonly rows: ReadonlyArray<Row>;
  readonly keys: ReadonlySet<string>;
  readonly hasNull: boolean;
}

export interface QueryResult {
  readonly columns: string[];
  readonly rows: Value[][];
}

export class Executor {
  readonly #data: TableData;
  readonly #cache = new WeakMap<BoundQuery, SubResult>();

  constructor(data: TableData) {
    this.#data = data;
  }

  run(query: BoundQuery, outer: ReadonlyArray<Row> = []): QueryResult {
    return {
      columns: query.select.map((s) => s.name),
      rows: this.#rows(query, outer).map((r) => [...r]),
    };
  }

  #sub(query: BoundQuery, ctx: Ctx): SubResult {
    const cached = query.outerDepth === 0 ? this.#cache.get(query) : undefined;
    if (cached) return cached;
    const rows = this.#rows(query, ctx.stack);
    const keys = new Set<string>();
    let hasNull = false;
    for (const row of rows) {
      if (row[0] === null) hasNull = true;
      else keys.add(keyOfValues([row[0]!]));
    }
    const result = { rows, keys, hasNull };
    if (query.outerDepth === 0) this.#cache.set(query, result);
    return result;
  }

  #eval(e: BExpr, ctx: Ctx): Value {
    switch (e.k) {
      case "lit":
        return e.v;
      case "col":
        return ctx.stack[e.depth]![e.index] ?? null;
      case "groupRef":
        return ctx.group!.keys[e.index]!;
      case "aggRef":
        return ctx.group!.aggs[e.index]!;
      case "agg":
        throw new SqlError("aggregate used outside a grouped query");
      case "neg": {
        const v = this.#eval(e.e, ctx);
        return v === null ? null : -toNumber(v, "-");
      }
      case "not": {
        const v = this.#eval(e.e, ctx);
        return v === null ? null : v !== true;
      }
      case "bin":
        return this.#binary(e, ctx);
      case "isNull":
        return (this.#eval(e.e, ctx) === null) !== e.negated;
      case "distinct": {
        const l = this.#eval(e.l, ctx);
        const r = this.#eval(e.r, ctx);
        const same = l === null || r === null ? l === r : sqlEquals(l, r) === true;
        return same === e.negated;
      }
      case "inList": {
        const v = this.#eval(e.e, ctx);
        const items = e.items.map((item) => this.#eval(item, ctx));
        const keys = new Set(items.filter((x) => x !== null).map((x) => keyOfValues([x])));
        const found = membership(v, keys, items.includes(null), items.length);
        return e.negated && found !== null ? !found : found;
      }
      case "coalesce": {
        for (const arg of e.args) {
          const v = this.#eval(arg, ctx);
          if (v !== null) return v;
        }
        return null;
      }
      case "sub": {
        const result = this.#sub(e.query, ctx);
        if (e.mode === "exists") return result.rows.length > 0;
        if (e.mode === "scalar") {
          if (result.rows.length > 1)
            throw new SqlError("more than one row returned by a subquery used as an expression");
          return result.rows[0]?.[0] ?? null;
        }
        const found = membership(
          this.#eval(e.e!, ctx),
          result.keys,
          result.hasNull,
          result.rows.length,
        );
        return e.negated && found !== null ? !found : found;
      }
    }
  }

  #binary(e: Extract<BExpr, { k: "bin" }>, ctx: Ctx): Value {
    const l = this.#eval(e.l, ctx);
    if (e.op === "and" && l === false) return false;
    if (e.op === "or" && l === true) return true;
    const r = this.#eval(e.r, ctx);
    switch (e.op) {
      case "and":
      case "or":
        return logical(e.op, l, r);
      case "=":
        return sqlEquals(l, r);
      case "<>": {
        const eq = sqlEquals(l, r);
        return eq === null ? null : !eq;
      }
      case "<":
      case "<=":
      case ">":
      case ">=": {
        if (l === null || r === null) return null;
        const c = compareValues(l, r);
        return e.op === "<" ? c < 0 : e.op === "<=" ? c <= 0 : e.op === ">" ? c > 0 : c >= 0;
      }
      default:
        return arithmetic(e.op, l, r);
    }
  }

  #test(predicates: ReadonlyArray<BExpr>, ctx: Ctx): boolean {
    return predicates.every((p) => this.#eval(p, ctx) === true);
  }

  #source(tree: JoinTree, query: BoundQuery, outer: ReadonlyArray<Row>): Row[] {
    if (tree.op === "Scan") {
      const rel = query.relations[tree.rel]!;
      const out: Row[] = [];
      for (const stored of this.#data(rel.table)) {
        const row = Array.from<Value>({ length: query.width }).fill(null);
        for (let i = 0; i < stored.length; i++) row[rel.offset + i] = stored[i]!;
        if (this.#test(tree.filters, { stack: [row, ...outer], group: null })) out.push(row);
      }
      return out;
    }
    const left = this.#source(tree.left, query, outer);
    const right = this.#source(tree.right, query, outer);
    const rel = query.relations[tree.rel]!;
    const merge = (l: Row, r: Row) => {
      const row = l.slice();
      for (let i = rel.offset; i < rel.offset + rel.columns.length; i++) row[i] = r[i]!;
      return row;
    };
    const keyFor = (exprs: ReadonlyArray<BExpr>, row: Row): string | null => {
      const ctx = { stack: [row, ...outer], group: null };
      const values = exprs.map((x) => this.#eval(x, ctx));
      return values.includes(null) ? null : keyOfValues(values);
    };
    const buckets = new Map<string, Row[]>();
    if (tree.equi.length > 0) {
      for (const r of right) {
        const key = keyFor(
          tree.equi.map(([, x]) => x),
          r,
        );
        if (key === null) continue;
        const bucket = buckets.get(key);
        if (bucket) bucket.push(r);
        else buckets.set(key, [r]);
      }
    }
    const out: Row[] = [];
    for (const l of left) {
      let candidates: ReadonlyArray<Row> = right;
      if (tree.equi.length > 0) {
        const key = keyFor(
          tree.equi.map(([x]) => x),
          l,
        );
        candidates = key === null ? [] : (buckets.get(key) ?? []);
      }
      let matched = false;
      for (const r of candidates) {
        const row = merge(l, r);
        if (!this.#test(tree.residual, { stack: [row, ...outer], group: null })) continue;
        matched = true;
        out.push(row);
      }
      if (!matched && tree.kind === "left") out.push(l);
    }
    return out;
  }

  #aggregate(fn: AggFn, values: Value[], star: boolean, distinct: boolean): Value {
    let present = star ? values : values.filter((v) => v !== null);
    if (distinct) {
      const seen = new Set<string>();
      present = present.filter((v) => {
        const key = keyOfValues([v]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    if (fn === "count") return present.length;
    if (present.length === 0) return null;
    if (fn === "min" || fn === "max") {
      return present.reduce((best, v) => {
        const c = compareValues(v!, best!);
        return (fn === "min" ? c < 0 : c > 0) ? v : best;
      });
    }
    const sum = present.reduce<number>((acc, v) => acc + toNumber(v!, fn.toUpperCase()), 0);
    return fn === "sum" ? sum : sum / present.length;
  }

  #groups(query: BoundQuery, rows: Row[], outer: ReadonlyArray<Row>): Group[] {
    const buckets = new Map<string, { keys: Value[]; rows: Row[] }>();
    if (query.groupBy.length === 0) buckets.set("", { keys: [], rows });
    else {
      for (const row of rows) {
        const ctx = { stack: [row, ...outer], group: null };
        const keys = query.groupBy.map((g) => this.#eval(g, ctx));
        const key = keyOfValues(keys);
        const bucket = buckets.get(key);
        if (bucket) bucket.rows.push(row);
        else buckets.set(key, { keys, rows: [row] });
      }
    }
    return [...buckets.values()].map(({ keys, rows: members }) => ({
      keys,
      aggs: query.aggregates.map((agg) => {
        const values = members.map((row) =>
          agg.arg ? this.#eval(agg.arg, { stack: [row, ...outer], group: null }) : 1,
        );
        return this.#aggregate(agg.fn, values, agg.arg === null, agg.distinct);
      }),
    }));
  }

  #rows(query: BoundQuery, outer: ReadonlyArray<Row>): Row[] {
    const logical = plan(query);
    const source = logical.tree ? this.#source(logical.tree, query, outer) : [[]];
    const filtered = source.filter((row) =>
      this.#test(logical.filters, { stack: [row, ...outer], group: null }),
    );
    const contexts: Ctx[] = query.grouped
      ? this.#groups(query, filtered, outer)
          .map((group) => ({ stack: [[], ...outer], group }))
          .filter((ctx) => query.having === null || this.#eval(query.having, ctx) === true)
      : filtered.map((row) => ({ stack: [row, ...outer], group: null }));
    let produced = contexts.map((ctx) => {
      const values = query.select.map((s) => this.#eval(s.expr, ctx));
      const sortKeys = query.order.map((o) =>
        o.output !== null ? values[o.output]! : this.#eval(o.expr!, ctx),
      );
      return { values, sortKeys };
    });
    if (query.order.length > 0) {
      produced = produced.sort((a, b) => {
        for (let i = 0; i < query.order.length; i++) {
          const o = query.order[i]!;
          const x = a.sortKeys[i]!;
          const y = b.sortKeys[i]!;
          if (x === null && y === null) continue;
          if (x === null || y === null) return (x === null) === o.nullsFirst ? -1 : 1;
          const c = compareValues(x, y);
          if (c !== 0) return o.desc ? -c : c;
        }
        return 0;
      });
    }
    let out = produced.map((p) => p.values);
    if (query.distinct) {
      const seen = new Set<string>();
      out = out.filter((row) => {
        const key = keyOfValues(row);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    const start = query.offset ?? 0;
    return out.slice(start, query.limit === null ? undefined : start + query.limit);
  }
}
