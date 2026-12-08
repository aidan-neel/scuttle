import { describe, expect, test } from "bun:test";
import { Database } from "../src/index.ts";
import { rows, shop } from "./fixture.ts";

describe("three-valued logic", () => {
  test("comparisons with NULL are unknown and filtered out by WHERE", () => {
    const db = shop();
    expect(
      rows(db, "select id from customers where city = 'london' or city <> 'london' order by id"),
    ).toEqual([[1], [3], [4]]);
    expect(rows(db, "select id from customers where not (city = 'paris') order by id")).toEqual([
      [1],
      [4],
    ]);
  });

  test("unknown OR true is true and unknown AND false is false", () => {
    const db = shop();
    expect(rows(db, "select id from customers where city = 'x' or id = 2")).toEqual([[2]]);
    expect(
      rows(db, "select id from customers where not (city = 'x' and id = 9) order by id"),
    ).toEqual([[1], [2], [3], [4]]);
  });

  test("NOT IN against a list holding NULL matches nothing", () => {
    const db = shop();
    expect(rows(db, "select id from customers where id not in (1, null)")).toEqual([]);
    expect(rows(db, "select id from customers where id in (1, null)")).toEqual([[1]]);
  });

  test("NOT IN against a subquery that yields a NULL matches nothing", () => {
    const db = shop();
    expect(
      rows(db, "select id from customers where id not in (select customer_id from orders)"),
    ).toEqual([]);
    expect(
      rows(
        db,
        "select id from customers where id not in (select customer_id from orders where customer_id is not null) order by id",
      ),
    ).toEqual([[4]]);
  });

  test("IN and NOT IN against an empty subquery", () => {
    const db = shop();
    expect(
      rows(
        db,
        "select count(*) from customers where city not in (select status from orders where id > 99)",
      ),
    ).toEqual([[4]]);
    expect(
      rows(
        db,
        "select count(*) from customers where city in (select status from orders where id > 99)",
      ),
    ).toEqual([[0]]);
  });

  test("a NULL operand of IN is unknown even when the list has no NULL", () => {
    const db = shop();
    expect(rows(db, "select id from customers where not (city in ('london', 'paris'))")).toEqual(
      [],
    );
  });

  test("IS DISTINCT FROM treats NULLs as equal to each other", () => {
    const db = shop();
    expect(
      rows(db, "select id from customers where city is distinct from 'london' order by id"),
    ).toEqual([[2], [3]]);
    expect(rows(db, "select id from customers where city is not distinct from null")).toEqual([
      [2],
    ]);
    expect(
      rows(
        db,
        "select null is distinct from null, 1 is distinct from null, 1 is not distinct from 1",
      ),
    ).toEqual([[false, true, true]]);
  });

  test("values of different types are never equal", () => {
    const db = new Database();
    db.createTable("t", ["v"]);
    db.insert("t", [{ v: 1 }, { v: "1" }, { v: true }]);
    expect(rows(db, "select count(*) from t where v = 1")).toEqual([[1]]);
    expect(rows(db, "select count(distinct v) from t")).toEqual([[3]]);
  });

  test("COALESCE and arithmetic propagate NULL", () => {
    const db = shop();
    expect(
      rows(
        db,
        "select id, coalesce(total, 0) + 1, total * 2 from orders where id in (12, 13) order by id",
      ),
    ).toEqual([
      [12, 1, null],
      [13, 71, 140],
    ]);
  });

  test("division by zero is an error, not Infinity", () => {
    const db = shop();
    expect(() => db.query("select total / 0 from orders")).toThrow(/division by zero/);
  });
});

describe("outer joins", () => {
  test("LEFT JOIN keeps unmatched left rows with NULLs", () => {
    const db = shop();
    expect(
      rows(
        db,
        "select c.name, o.id from customers c left join orders o on o.customer_id = c.id order by c.id, o.id",
      ),
    ).toEqual([
      ["ada", 10],
      ["ada", 11],
      ["bob", 12],
      ["cy", 13],
      ["dee", null],
    ]);
  });

  test("a right-side filter in ON keeps the left row; the same filter in WHERE drops it", () => {
    const db = shop();
    const on =
      "select c.id, o.id from customers c left join orders o on o.customer_id = c.id and o.status = 'open' order by c.id";
    expect(rows(db, on)).toEqual([
      [1, 11],
      [2, null],
      [3, null],
      [4, null],
    ]);
    const where =
      "select c.id, o.id from customers c left join orders o on o.customer_id = c.id where o.status = 'open' order by c.id";
    expect(rows(db, where)).toEqual([[1, 11]]);
  });

  test("a left-side filter in ON never removes left rows", () => {
    const db = shop();
    const sql =
      "select c.id, o.id from customers c left join orders o on o.customer_id = c.id and c.city = 'london' order by c.id, o.id";
    expect(rows(db, sql)).toEqual([
      [1, 10],
      [1, 11],
      [2, null],
      [3, null],
      [4, null],
    ]);
  });

  test("IS NULL on the right side after a LEFT JOIN finds the anti-join", () => {
    const db = shop();
    expect(
      rows(
        db,
        "select c.name from customers c left join orders o on o.customer_id = c.id where o.id is null",
      ),
    ).toEqual([["dee"]]);
  });

  test("an IS NULL test on a nullable right column is not pushed below the join", () => {
    const db = shop();
    const sql =
      "select c.id from customers c left join orders o on o.customer_id = c.id where o.total is null order by c.id";
    expect(rows(db, sql)).toEqual([[2], [4]]);
  });

  test("NULL join keys never match", () => {
    const db = shop();
    db.createTable("tags", ["customer_id", "tag"]);
    db.insert("tags", [{ customer_id: null, tag: "x" }]);
    expect(
      rows(db, "select o.id from orders o join tags t on t.customer_id = o.customer_id"),
    ).toEqual([]);
  });

  test("chained LEFT JOINs keep rows through two levels", () => {
    const db = shop();
    const sql = `select c.id, o.id, i.sku from customers c
      left join orders o on o.customer_id = c.id
      left join items i on i.order_id = o.id and i.sku = 'pen'
      order by c.id, o.id`;
    expect(rows(db, sql)).toEqual([
      [1, 10, "pen"],
      [1, 11, null],
      [2, 12, null],
      [3, 13, "pen"],
      [4, null, null],
    ]);
  });
});
