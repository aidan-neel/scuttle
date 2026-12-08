# Make the mini SQL engine correct

This repository is a small in-memory SQL engine: a lexer, parser, binder, planner and executor behind the `Database` class in `src/index.ts`. Analysts use it for ad-hoc reports. Simple queries work and the smoke tests pass, but reports disagree with PostgreSQL. Rows vanish from outer joins, `NOT IN` returns rows it shouldn't, empty reports have no totals row, and large joins are slow.

Bring the engine up to the contract below. Keep the public API exported from `src/index.ts` unchanged, use only Bun built-ins, and keep every source file under 500 lines. Add tests for what you fix.

## API

- `createTable(name, columns)` and `insert(table, rows)`. Rows are objects keyed by column name. A missing column is `NULL`. Values are finite numbers, strings, booleans or `null`.
- `query(sql)` returns `{ columns, rows }`. Column names are the alias, or the column or function name.
- `explain(sql)` returns the plan tree without running the query. It is a `PlanNode`: `{ op, children, table?, alias?, kind?, predicate? }`. `op` is one of `Scan`, `Filter`, `Join`, `Aggregate`, `Project`, `Sort`, `Distinct`, `Limit` or `Values`. A `Filter` sits directly above the subtree it filters. A `Join` has its left input first and the joined table second, plus `kind` (`"inner"` or `"left"`).
- Every error the engine raises is a `SqlError`.

## Semantics

Follow PostgreSQL wherever the supported grammar overlaps with it. In particular:

- **NULL logic** is three-valued. A comparison with `NULL` is unknown. `WHERE`, `ON` and `HAVING` keep a row only when the condition is true. `IN` and `NOT IN` follow the SQL rules for lists and subqueries that contain `NULL`. `IS [NOT] DISTINCT FROM` compares `NULL` as an ordinary value. `COALESCE` returns its first non-NULL argument.
- **Types**: values of different types are never equal. Ordering them is an error. `/` and `%` by zero are errors.
- **Joins**: `JOIN` / `INNER JOIN` and `LEFT [OUTER] JOIN` with an `ON` condition. A `LEFT JOIN` keeps every left row. An `ON` condition only decides which right rows match, and a `WHERE` condition filters the joined result. `NULL` join keys never match.
- **Aggregates**: `COUNT(*)`, `COUNT(x)`, `COUNT(DISTINCT x)`, `SUM`, `AVG`, `MIN` and `MAX` work with `GROUP BY` and `HAVING`. Aggregates over zero rows without `GROUP BY` return one row. `COUNT` is 0 there and the others are `NULL`. `NULL` group keys form one group. Selecting a column that is neither grouped nor aggregated is an error, and so is an aggregate in `WHERE` or `ON`, or one nested inside another.
- **Ordering and paging**: `ORDER BY` takes expressions, output aliases or 1-based positions, with `ASC`/`DESC` and `NULLS FIRST`/`NULLS LAST`. By default `NULL` sorts as larger than every value. Sorting is stable. `DISTINCT` applies to the output rows. `OFFSET` skips rows, then `LIMIT` takes rows.
- **Subqueries**: scalar subqueries, `EXISTS`, and `IN (SELECT ...)`. They may refer to columns of any enclosing query, and an unqualified name binds to the nearest scope that has it. A scalar subquery with no rows is `NULL`, and one with more than one row is an error. An ambiguous column reference is an error.

## Planning and performance

- Push single-table predicates down to the table they read whenever that cannot change the result. For an inner join, a single-table `WHERE` predicate must appear in `explain` as a `Filter` below the `Join`. A pushdown must never change the result of an outer join.
- An equality join between two tables of several thousand rows each must run in well under a second. A subquery that does not refer to the outer query must not be re-run for every outer row.
