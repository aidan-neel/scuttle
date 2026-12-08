import type { Value } from "./ast.ts";
import { bindSelect } from "./binder.ts";
import { Executor, type QueryResult } from "./executor.ts";
import { SqlError } from "./lexer.ts";
import { parse } from "./parser.ts";
import { describePlan, type PlanNode } from "./planner.ts";
import { checkValue, type Row } from "./values.ts";

export { SqlError };
export type { PlanNode, QueryResult, Value };

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

interface Table {
  readonly columns: ReadonlyArray<string>;
  readonly rows: Row[];
}

export class Database {
  readonly #tables = new Map<string, Table>();

  createTable(name: string, columns: ReadonlyArray<string>): void {
    const table = name.toLowerCase();
    const cols = columns.map((c) => c.toLowerCase());
    if (!IDENTIFIER.test(table)) throw new SqlError(`invalid table name "${name}"`);
    if (this.#tables.has(table)) throw new SqlError(`relation "${table}" already exists`);
    if (cols.length === 0) throw new SqlError(`table "${table}" needs at least one column`);
    for (const col of cols)
      if (!IDENTIFIER.test(col)) throw new SqlError(`invalid column name "${col}"`);
    if (new Set(cols).size !== cols.length)
      throw new SqlError(`table "${table}" has a duplicate column`);
    this.#tables.set(table, { columns: cols, rows: [] });
  }

  insert(name: string, rows: ReadonlyArray<Readonly<Record<string, unknown>>>): number {
    const table = this.#tables.get(name.toLowerCase());
    if (!table) throw new SqlError(`relation "${name}" does not exist`);
    const prepared = rows.map((row) => {
      const lower = new Map(Object.entries(row).map(([k, v]) => [k.toLowerCase(), v]));
      for (const key of lower.keys())
        if (!table.columns.includes(key))
          throw new SqlError(`column "${key}" of relation "${name}" does not exist`);
      return table.columns.map((col) => checkValue(lower.get(col) ?? null, `${name}.${col}`));
    });
    table.rows.push(...prepared);
    return prepared.length;
  }

  query(sql: string): QueryResult {
    const bound = bindSelect(parse(sql), (t) => this.#tables.get(t)?.columns);
    return new Executor((t) => this.#tables.get(t)!.rows).run(bound);
  }

  explain(sql: string): PlanNode {
    return describePlan(bindSelect(parse(sql), (t) => this.#tables.get(t)?.columns));
  }
}
