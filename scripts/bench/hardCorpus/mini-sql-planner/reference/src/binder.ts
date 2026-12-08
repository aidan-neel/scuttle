import type { BinaryOp, Expr, Select, Value } from "./ast.ts";
import { SqlError } from "./lexer.ts";

export interface Relation {
  readonly table: string;
  readonly alias: string;
  readonly columns: ReadonlyArray<string>;
  readonly offset: number;
  readonly nullable: boolean;
}

export type AggFn = "count" | "sum" | "avg" | "min" | "max";

export type BExpr =
  | { readonly k: "lit"; readonly v: Value }
  | {
      readonly k: "col";
      readonly depth: number;
      readonly index: number;
      readonly rel: number;
      readonly name: string;
    }
  | { readonly k: "neg" | "not"; readonly e: BExpr }
  | { readonly k: "bin"; readonly op: BinaryOp; readonly l: BExpr; readonly r: BExpr }
  | { readonly k: "isNull"; readonly negated: boolean; readonly e: BExpr }
  | { readonly k: "distinct"; readonly negated: boolean; readonly l: BExpr; readonly r: BExpr }
  | {
      readonly k: "inList";
      readonly negated: boolean;
      readonly e: BExpr;
      readonly items: ReadonlyArray<BExpr>;
    }
  | {
      readonly k: "sub";
      readonly mode: "scalar" | "exists" | "in";
      readonly negated: boolean;
      readonly e: BExpr | null;
      readonly query: BoundQuery;
    }
  | { readonly k: "coalesce"; readonly args: ReadonlyArray<BExpr> }
  | {
      readonly k: "agg";
      readonly fn: AggFn;
      readonly arg: BExpr | null;
      readonly distinct: boolean;
    }
  | { readonly k: "groupRef"; readonly index: number }
  | { readonly k: "aggRef"; readonly index: number };

export interface BoundJoin {
  readonly kind: "inner" | "left";
  readonly rel: number;
  readonly on: BExpr;
}

export interface BoundOrder {
  readonly output: number | null;
  readonly expr: BExpr | null;
  readonly desc: boolean;
  readonly nullsFirst: boolean;
}

export interface BoundQuery {
  readonly relations: ReadonlyArray<Relation>;
  readonly width: number;
  readonly joins: ReadonlyArray<BoundJoin>;
  readonly where: BExpr | null;
  readonly grouped: boolean;
  readonly groupBy: ReadonlyArray<BExpr>;
  readonly aggregates: ReadonlyArray<Extract<BExpr, { k: "agg" }>>;
  readonly select: ReadonlyArray<{ readonly expr: BExpr; readonly name: string }>;
  readonly having: BExpr | null;
  readonly order: ReadonlyArray<BoundOrder>;
  readonly distinct: boolean;
  readonly limit: number | null;
  readonly offset: number | null;
  /** How many scopes out the query reads columns from; above 0 it must rerun per outer row. */
  readonly outerDepth: number;
}

export type Catalog = (table: string) => ReadonlyArray<string> | undefined;

interface Scope {
  readonly relations: Relation[];
  readonly parent: Scope | null;
  outerUse: number;
}

const AGGREGATES = new Set<string>(["count", "sum", "avg", "min", "max"]);

export const keyOf = (expr: BExpr): string =>
  JSON.stringify(expr, (k, v) => (k === "query" ? undefined : v));

const resolve = (scope: Scope, table: string | null, name: string): BExpr => {
  let depth = 0;
  for (let s: Scope | null = scope; s; s = s.parent, depth += 1) {
    const candidates = s.relations
      .map((rel, relIndex) => ({ rel, relIndex }))
      .filter(({ rel }) => (table === null || rel.alias === table) && rel.columns.includes(name));
    if (candidates.length > 1) throw new SqlError(`column reference "${name}" is ambiguous`);
    const found = candidates[0];
    if (!found) continue;
    if (depth > 0) scope.outerUse = Math.max(scope.outerUse, depth);
    return {
      k: "col",
      depth,
      index: found.rel.offset + found.rel.columns.indexOf(name),
      rel: found.relIndex,
      name,
    };
  }
  throw new SqlError(`column "${table ? `${table}.` : ""}${name}" does not exist`);
};

interface ExprOptions {
  readonly aggregates: "allow" | string;
  readonly insideAggregate?: boolean;
}

const bindExpr = (expr: Expr, scope: Scope, catalog: Catalog, options: ExprOptions): BExpr => {
  const recur = (e: Expr) => bindExpr(e, scope, catalog, options);
  const sub = (query: Select) => {
    const bound = bindSelect(query, catalog, scope);
    scope.outerUse = Math.max(scope.outerUse, bound.outerDepth - 1);
    return bound;
  };
  switch (expr.kind) {
    case "literal":
      return { k: "lit", v: expr.value };
    case "column":
      return resolve(scope, expr.table, expr.name);
    case "unary":
      return { k: expr.op === "-" ? "neg" : "not", e: recur(expr.operand) };
    case "binary":
      return { k: "bin", op: expr.op, l: recur(expr.left), r: recur(expr.right) };
    case "isNull":
      return { k: "isNull", negated: expr.negated, e: recur(expr.operand) };
    case "isDistinct":
      return { k: "distinct", negated: expr.negated, l: recur(expr.left), r: recur(expr.right) };
    case "inList":
      return {
        k: "inList",
        negated: expr.negated,
        e: recur(expr.operand),
        items: expr.items.map(recur),
      };
    case "inQuery": {
      const query = sub(expr.query);
      if (query.select.length !== 1) throw new SqlError("subquery must return exactly one column");
      return { k: "sub", mode: "in", negated: expr.negated, e: recur(expr.operand), query };
    }
    case "exists":
      return { k: "sub", mode: "exists", negated: false, e: null, query: sub(expr.query) };
    case "scalar": {
      const query = sub(expr.query);
      if (query.select.length !== 1) throw new SqlError("subquery must return exactly one column");
      return { k: "sub", mode: "scalar", negated: false, e: null, query };
    }
    case "call": {
      if (expr.name === "coalesce") {
        if (expr.args.length === 0) throw new SqlError("COALESCE needs at least one argument");
        return { k: "coalesce", args: expr.args.map(recur) };
      }
      if (!AGGREGATES.has(expr.name)) throw new SqlError(`function ${expr.name} does not exist`);
      if (options.aggregates !== "allow")
        throw new SqlError(`aggregate functions are not allowed in ${options.aggregates}`);
      if (options.insideAggregate) throw new SqlError("aggregate function calls cannot be nested");
      if (expr.star && expr.name !== "count") throw new SqlError(`${expr.name}(*) is not valid`);
      if (!expr.star && expr.args.length !== 1)
        throw new SqlError(`${expr.name} takes one argument`);
      const arg = expr.star
        ? null
        : bindExpr(expr.args[0]!, scope, catalog, { ...options, insideAggregate: true });
      return { k: "agg", fn: expr.name as AggFn, arg, distinct: expr.distinct };
    }
  }
};

const containsAgg = (e: BExpr): boolean => {
  switch (e.k) {
    case "agg":
      return true;
    case "neg":
    case "not":
    case "isNull":
      return containsAgg(e.e);
    case "bin":
    case "distinct":
      return containsAgg(e.l) || containsAgg(e.r);
    case "inList":
      return containsAgg(e.e) || e.items.some(containsAgg);
    case "coalesce":
      return e.args.some(containsAgg);
    case "sub":
      return e.e !== null && containsAgg(e.e);
    default:
      return false;
  }
};

/** Rewrites a select-list, HAVING or ORDER BY expression to read a group row. */
const toGroupExpr = (
  e: BExpr,
  groupKeys: ReadonlyArray<string>,
  aggs: Array<Extract<BExpr, { k: "agg" }>>,
): BExpr => {
  const at = groupKeys.indexOf(keyOf(e));
  if (at >= 0) return { k: "groupRef", index: at };
  const recur = (x: BExpr) => toGroupExpr(x, groupKeys, aggs);
  switch (e.k) {
    case "agg": {
      const key = keyOf(e);
      let index = aggs.findIndex((a) => keyOf(a) === key);
      if (index < 0) index = aggs.push(e) - 1;
      return { k: "aggRef", index };
    }
    case "col":
      if (e.depth === 0)
        throw new SqlError(
          `column "${e.name}" must appear in the GROUP BY clause or be used in an aggregate function`,
        );
      return e;
    case "neg":
    case "not":
      return { ...e, e: recur(e.e) };
    case "isNull":
      return { ...e, e: recur(e.e) };
    case "bin":
      return { ...e, l: recur(e.l), r: recur(e.r) };
    case "distinct":
      return { ...e, l: recur(e.l), r: recur(e.r) };
    case "inList":
      return { ...e, e: recur(e.e), items: e.items.map(recur) };
    case "coalesce":
      return { ...e, args: e.args.map(recur) };
    case "sub":
      if (e.query.outerDepth > 0)
        throw new SqlError("correlated subqueries are not supported in grouped queries");
      return { ...e, e: e.e === null ? null : recur(e.e) };
    default:
      return e;
  }
};

const outputName = (expr: Expr, alias: string | null): string =>
  alias ?? (expr.kind === "column" ? expr.name : expr.kind === "call" ? expr.name : "?column?");

export const bindSelect = (
  select: Select,
  catalog: Catalog,
  parent: Scope | null = null,
): BoundQuery => {
  const scope: Scope = { relations: [], parent, outerUse: 0 };
  const refs = select.from ? [{ ...select.from, kind: "inner" as const }, ...select.joins] : [];
  const seen = new Set<string>();
  let width = 0;
  for (const ref of refs) {
    const columns = catalog(ref.table);
    if (!columns) throw new SqlError(`relation "${ref.table}" does not exist`);
    if (seen.has(ref.alias))
      throw new SqlError(`table name "${ref.alias}" specified more than once`);
    seen.add(ref.alias);
    scope.relations.push({
      table: ref.table,
      alias: ref.alias,
      columns,
      offset: width,
      nullable: ref.kind === "left",
    });
    width += columns.length;
  }
  const joins = select.joins.map((join, i) => ({
    kind: join.kind,
    rel: i + 1,
    on: bindExpr(join.on, scope, catalog, { aggregates: "JOIN conditions" }),
  }));
  const where = select.where
    ? bindExpr(select.where, scope, catalog, { aggregates: "WHERE" })
    : null;
  const groupBy = select.groupBy.map((e) =>
    bindExpr(e, scope, catalog, { aggregates: "GROUP BY" }),
  );
  const items =
    select.items === "*"
      ? scope.relations.flatMap((rel, relIndex) =>
          rel.columns.map((name, i) => ({
            expr: { k: "col", depth: 0, index: rel.offset + i, rel: relIndex, name } as BExpr,
            name,
          })),
        )
      : select.items.map((item) => ({
          expr: bindExpr(item.expr, scope, catalog, { aggregates: "allow" }),
          name: outputName(item.expr, item.alias),
        }));
  if (select.items === "*" && items.length === 0)
    throw new SqlError("SELECT * needs a FROM clause");
  const having = select.having
    ? bindExpr(select.having, scope, catalog, { aggregates: "allow" })
    : null;
  const names = items.map((item) => item.name);
  const order = select.orderBy.map((item) => {
    const nullsFirst = item.nulls === null ? item.desc : item.nulls === "first";
    if (item.expr.kind === "literal" && typeof item.expr.value === "number") {
      const position = item.expr.value;
      if (!Number.isInteger(position) || position < 1 || position > items.length)
        throw new SqlError(`ORDER BY position ${position} is not in select list`);
      return { output: position - 1, expr: null, desc: item.desc, nullsFirst };
    }
    if (item.expr.kind === "column" && item.expr.table === null && names.includes(item.expr.name))
      return { output: names.indexOf(item.expr.name), expr: null, desc: item.desc, nullsFirst };
    return {
      output: null,
      expr: bindExpr(item.expr, scope, catalog, { aggregates: "allow" }),
      desc: item.desc,
      nullsFirst,
    };
  });
  const grouped =
    groupBy.length > 0 ||
    having !== null ||
    items.some((item) => containsAgg(item.expr)) ||
    order.some((o) => o.expr !== null && containsAgg(o.expr));
  const aggregates: Array<Extract<BExpr, { k: "agg" }>> = [];
  const groupKeys = groupBy.map(keyOf);
  const finish = (e: BExpr) => (grouped ? toGroupExpr(e, groupKeys, aggregates) : e);
  return {
    relations: scope.relations,
    width,
    joins,
    where,
    grouped,
    groupBy,
    aggregates,
    select: items.map((item) => ({ name: item.name, expr: finish(item.expr) })),
    having: having ? finish(having) : null,
    order: order.map((o) => (o.expr ? { ...o, expr: finish(o.expr) } : o)),
    distinct: select.distinct,
    limit: select.limit,
    offset: select.offset,
    outerDepth: scope.outerUse,
  };
};
