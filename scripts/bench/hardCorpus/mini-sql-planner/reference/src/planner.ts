import type { BExpr, BoundQuery } from "./binder.ts";

export interface ScanNode {
  readonly op: "Scan";
  readonly rel: number;
  readonly filters: BExpr[];
}

export interface JoinNode {
  readonly op: "Join";
  readonly kind: "inner" | "left";
  readonly rel: number;
  readonly left: JoinTree;
  readonly right: ScanNode;
  readonly equi: ReadonlyArray<readonly [BExpr, BExpr]>;
  readonly residual: ReadonlyArray<BExpr>;
}

export type JoinTree = ScanNode | JoinNode;

export interface LogicalPlan {
  readonly tree: JoinTree | null;
  readonly filters: ReadonlyArray<BExpr>;
}

export const splitAnd = (e: BExpr | null): BExpr[] =>
  e === null ? [] : e.k === "bin" && e.op === "and" ? [...splitAnd(e.l), ...splitAnd(e.r)] : [e];

/** Relations of the current scope an expression reads, and whether it holds a subquery. */
const footprint = (e: BExpr, rels = new Set<number>()): { rels: Set<number>; hasSub: boolean } => {
  let hasSub = false;
  const walk = (x: BExpr): void => {
    switch (x.k) {
      case "col":
        if (x.depth === 0) rels.add(x.rel);
        return;
      case "neg":
      case "not":
      case "isNull":
        return walk(x.e);
      case "bin":
      case "distinct":
        walk(x.l);
        return walk(x.r);
      case "inList":
        walk(x.e);
        return x.items.forEach(walk);
      case "coalesce":
        return x.args.forEach(walk);
      case "sub":
        hasSub = true;
        if (x.e) walk(x.e);
        return;
      default:
        return;
    }
  };
  walk(e);
  return { rels, hasSub };
};

const only = (e: BExpr): number | null => {
  const { rels, hasSub } = footprint(e);
  return !hasSub && rels.size === 1 ? [...rels][0]! : null;
};

const within = (e: BExpr, allowed: ReadonlySet<number>): boolean => {
  const { rels, hasSub } = footprint(e);
  return !hasSub && rels.size > 0 && [...rels].every((r) => allowed.has(r));
};

/**
 * Builds a left-deep join tree and pushes single-relation predicates down to their scans where
 * that cannot change the result. WHERE predicates on the null-supplying side of a LEFT JOIN stay
 * above the join, and ON predicates of a LEFT JOIN never filter its preserved (left) side.
 */
export const plan = (query: BoundQuery): LogicalPlan => {
  if (query.relations.length === 0) return { tree: null, filters: splitAnd(query.where) };
  const scans: ScanNode[] = query.relations.map((_, rel) => ({ op: "Scan", rel, filters: [] }));
  const nullable = (rel: number) => query.relations[rel]!.nullable;
  const top: BExpr[] = [];
  for (const conjunct of splitAnd(query.where)) {
    const rel = only(conjunct);
    if (rel !== null && !nullable(rel)) scans[rel]!.filters.push(conjunct);
    else top.push(conjunct);
  }
  let tree: JoinTree = scans[0]!;
  const left = new Set<number>([0]);
  for (const join of query.joins) {
    const equi: Array<readonly [BExpr, BExpr]> = [];
    const residual: BExpr[] = [];
    for (const conjunct of splitAnd(join.on)) {
      const rel = only(conjunct);
      if (rel === join.rel) {
        scans[rel]!.filters.push(conjunct);
        continue;
      }
      if (join.kind === "inner" && rel !== null && left.has(rel) && !nullable(rel)) {
        scans[rel]!.filters.push(conjunct);
        continue;
      }
      if (conjunct.k === "bin" && conjunct.op === "=") {
        const right = new Set([join.rel]);
        if (within(conjunct.l, left) && within(conjunct.r, right)) {
          equi.push([conjunct.l, conjunct.r]);
          continue;
        }
        if (within(conjunct.r, left) && within(conjunct.l, right)) {
          equi.push([conjunct.r, conjunct.l]);
          continue;
        }
      }
      residual.push(conjunct);
    }
    tree = {
      op: "Join",
      kind: join.kind,
      rel: join.rel,
      left: tree,
      right: scans[join.rel]!,
      equi,
      residual,
    };
    left.add(join.rel);
  }
  return { tree, filters: top };
};

export interface PlanNode {
  readonly op: string;
  readonly table?: string;
  readonly alias?: string;
  readonly kind?: string;
  readonly predicate?: string;
  readonly children: ReadonlyArray<PlanNode>;
}

const show = (e: BExpr, query: BoundQuery): string => {
  const s = (x: BExpr) => show(x, query);
  switch (e.k) {
    case "lit":
      return e.v === null ? "NULL" : typeof e.v === "string" ? `'${e.v}'` : String(e.v);
    case "col":
      return e.depth === 0 ? `${query.relations[e.rel]!.alias}.${e.name}` : `outer.${e.name}`;
    case "neg":
      return `-${s(e.e)}`;
    case "not":
      return `NOT ${s(e.e)}`;
    case "bin":
      return `(${s(e.l)} ${e.op.toUpperCase()} ${s(e.r)})`;
    case "isNull":
      return `${s(e.e)} IS ${e.negated ? "NOT " : ""}NULL`;
    case "distinct":
      return `${s(e.l)} IS ${e.negated ? "NOT " : ""}DISTINCT FROM ${s(e.r)}`;
    case "inList":
      return `${s(e.e)} ${e.negated ? "NOT " : ""}IN (${e.items.map(s).join(", ")})`;
    case "coalesce":
      return `COALESCE(${e.args.map(s).join(", ")})`;
    case "sub":
      return `${e.e ? `${s(e.e)} ${e.negated ? "NOT " : ""}IN ` : ""}${e.mode === "exists" ? "EXISTS " : ""}(subquery)`;
    case "agg":
      return `${e.fn.toUpperCase()}(${e.arg ? s(e.arg) : "*"})`;
    case "groupRef":
      return `group#${e.index}`;
    case "aggRef":
      return `agg#${e.index}`;
  }
};

const treeNode = (node: JoinTree, query: BoundQuery): PlanNode => {
  if (node.op === "Scan") {
    const rel = query.relations[node.rel]!;
    const scan: PlanNode = { op: "Scan", table: rel.table, alias: rel.alias, children: [] };
    return node.filters.length === 0
      ? scan
      : {
          op: "Filter",
          predicate: node.filters.map((f) => show(f, query)).join(" AND "),
          children: [scan],
        };
  }
  const condition = [
    ...node.equi.map(([l, r]) => `${show(l, query)} = ${show(r, query)}`),
    ...node.residual.map((f) => show(f, query)),
  ];
  return {
    op: "Join",
    kind: node.kind,
    predicate: condition.join(" AND "),
    children: [treeNode(node.left, query), treeNode(node.right, query)],
  };
};

/** A readable plan tree: what `Database.explain` returns. */
export const describePlan = (query: BoundQuery): PlanNode => {
  const logical = plan(query);
  let node: PlanNode = logical.tree
    ? treeNode(logical.tree, query)
    : { op: "Values", children: [] };
  if (logical.filters.length > 0)
    node = {
      op: "Filter",
      predicate: logical.filters.map((f) => show(f, query)).join(" AND "),
      children: [node],
    };
  if (query.grouped) node = { op: "Aggregate", children: [node] };
  if (query.having) node = { op: "Filter", predicate: show(query.having, query), children: [node] };
  node = { op: "Project", children: [node] };
  if (query.order.length > 0) node = { op: "Sort", children: [node] };
  if (query.distinct) node = { op: "Distinct", children: [node] };
  if (query.limit !== null || query.offset !== null) node = { op: "Limit", children: [node] };
  return node;
};
