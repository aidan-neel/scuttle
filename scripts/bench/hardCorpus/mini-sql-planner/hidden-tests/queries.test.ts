import { describe, expect, test } from "bun:test";
import { Database, SqlError } from "../src/index.ts";
import { rows, shop } from "./fixture.ts";

describe("aggregation", () => {
  test("aggregates over an empty input still return one row", () => {
    const db = shop();
    expect(
      db.query(
        "select count(*), count(total), sum(total), avg(total), min(total), max(total) from orders where id < 0",
      ),
    ).toEqual({
      columns: ["count", "count", "sum", "avg", "min", "max"],
      rows: [[0, 0, null, null, null, null]],
    });
  });

  test("GROUP BY over an empty input returns no rows", () => {
    const db = shop();
    expect(rows(db, "select status, count(*) from orders where id < 0 group by status")).toEqual(
      [],
    );
  });

  test("COUNT(col), SUM and AVG skip NULLs; COUNT(*) does not", () => {
    const db = shop();
    expect(
      rows(
        db,
        "select count(*), count(total), sum(total), avg(total) from orders where status = 'paid'",
      ),
    ).toEqual([[3, 2, 120, 60]]);
  });

  test("COUNT(DISTINCT) ignores NULL and duplicates", () => {
    const db = shop();
    expect(
      rows(
        db,
        "select count(distinct customer_id), count(distinct city) from orders o left join customers c on c.id = o.customer_id",
      ),
    ).toEqual([[3, 2]]);
  });

  test("NULL group keys form one group", () => {
    const db = shop();
    expect(
      rows(db, "select city, count(*) as n from customers group by city order by city"),
    ).toEqual([
      ["london", 2],
      ["paris", 1],
      [null, 1],
    ]);
  });

  test("group keys of different types do not collide", () => {
    const db = new Database();
    db.createTable("t", ["a", "b"]);
    db.insert("t", [
      { a: "x|y", b: "z" },
      { a: "x", b: "y|z" },
      { a: 1, b: null },
      { a: "1", b: null },
    ]);
    expect(rows(db, "select count(*) from t group by a, b")).toEqual([[1], [1], [1], [1]]);
  });

  test("HAVING filters groups by an aggregate not in the select list", () => {
    const db = shop();
    const sql =
      "select customer_id from orders group by customer_id having sum(total) > 30 order by customer_id";
    expect(rows(db, sql)).toEqual([[1], [3]]);
  });

  test("ORDER BY an aggregate and a select alias", () => {
    const db = shop();
    const sql = "select status, count(*) as n from orders group by status order by n desc, status";
    expect(rows(db, sql)).toEqual([
      ["paid", 3],
      ["open", 2],
    ]);
  });

  test("selecting an ungrouped column is an error", () => {
    const db = shop();
    expect(() => db.query("select status, total from orders group by status")).toThrow(SqlError);
    expect(() => db.query("select name, count(*) from customers")).toThrow(SqlError);
  });

  test("aggregates are rejected in WHERE and cannot be nested", () => {
    const db = shop();
    expect(() => db.query("select id from orders where count(*) > 1")).toThrow(SqlError);
    expect(() => db.query("select sum(count(*)) from orders")).toThrow(SqlError);
  });
});

describe("ordering and paging", () => {
  test("NULLs sort last ascending and first descending by default", () => {
    const db = shop();
    expect(rows(db, "select id from orders order by total")).toEqual([
      [14],
      [11],
      [10],
      [13],
      [12],
    ]);
    expect(rows(db, "select id from orders order by total desc")).toEqual([
      [12],
      [13],
      [10],
      [11],
      [14],
    ]);
  });

  test("NULLS FIRST and NULLS LAST override the default", () => {
    const db = shop();
    expect(rows(db, "select id from orders order by total nulls first")).toEqual([
      [12],
      [14],
      [11],
      [10],
      [13],
    ]);
    expect(rows(db, "select id from orders order by total desc nulls last")).toEqual([
      [13],
      [10],
      [11],
      [14],
      [12],
    ]);
  });

  test("sorting is stable across keys and by ordinal", () => {
    const db = shop();
    expect(rows(db, "select status, id from orders order by 1, 2 desc")).toEqual([
      ["open", 14],
      ["open", 11],
      ["paid", 13],
      ["paid", 12],
      ["paid", 10],
    ]);
  });

  test("OFFSET skips before LIMIT takes", () => {
    const db = shop();
    expect(rows(db, "select id from orders order by id limit 2 offset 1")).toEqual([[11], [12]]);
    expect(rows(db, "select id from orders order by id limit 10 offset 4")).toEqual([[14]]);
    expect(rows(db, "select id from orders order by id limit 0")).toEqual([]);
  });

  test("DISTINCT applies before LIMIT", () => {
    const db = shop();
    expect(rows(db, "select distinct status from orders order by status limit 2")).toEqual([
      ["open"],
      ["paid"],
    ]);
  });
});

describe("subqueries", () => {
  test("a correlated scalar subquery runs per outer row", () => {
    const db = shop();
    const sql =
      "select c.name, (select sum(o.total) from orders o where o.customer_id = c.id) as spent from customers c order by c.id";
    expect(rows(db, sql)).toEqual([
      ["ada", 70],
      ["bob", null],
      ["cy", 70],
      ["dee", null],
    ]);
  });

  test("correlated EXISTS and NOT EXISTS", () => {
    const db = shop();
    expect(
      rows(
        db,
        "select id from customers c where exists (select 1 from orders o where o.customer_id = c.id and o.status = 'open')",
      ),
    ).toEqual([[1]]);
    expect(
      rows(
        db,
        "select id from customers c where not exists (select 1 from orders o where o.customer_id = c.id) order by id",
      ),
    ).toEqual([[4]]);
  });

  test("a subquery can read a column two scopes out", () => {
    const db = shop();
    const sql = `select c.id from customers c where exists (
      select 1 from orders o where o.customer_id = c.id and exists (
        select 1 from items i where i.order_id = o.id and i.qty > 4 and c.city = 'paris'))`;
    expect(rows(db, sql)).toEqual([[3]]);
  });

  test("an unqualified name binds to the nearest scope", () => {
    const db = shop();
    const sql =
      "select id from customers where id in (select customer_id from orders where id = 13)";
    expect(rows(db, sql)).toEqual([[3]]);
  });

  test("a scalar subquery with no rows is NULL and with two rows is an error", () => {
    const db = shop();
    expect(rows(db, "select (select id from orders where id = 99)")).toEqual([[null]]);
    expect(() => db.query("select (select id from orders where status = 'open')")).toThrow(
      /more than one row/,
    );
  });
});

describe("name resolution", () => {
  test("ambiguous or unknown names are errors and a qualified name is not", () => {
    const db = shop();
    expect(() =>
      db.query("select id from customers c join orders o on o.customer_id = c.id"),
    ).toThrow(/ambiguous/);
    expect(
      rows(db, "select o.id from customers c join orders o on o.customer_id = c.id where c.id = 3"),
    ).toEqual([[13]]);
    expect(() => db.query("select nope from customers")).toThrow(SqlError);
    expect(() => db.query("select * from nope")).toThrow(SqlError);
    expect(() => db.query("select c.total from customers c")).toThrow(SqlError);
  });
});
