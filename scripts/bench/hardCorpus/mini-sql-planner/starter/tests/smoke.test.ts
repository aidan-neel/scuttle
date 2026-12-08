import { expect, test } from "bun:test";
import { Database } from "../src/index.ts";

test("selects and filters rows from one table", () => {
  const db = new Database();
  db.createTable("people", ["id", "name", "age"]);
  db.insert("people", [
    { id: 1, name: "ann", age: 31 },
    { id: 2, name: "ben", age: 25 },
  ]);
  expect(db.query("select name from people where age > 30")).toEqual({
    columns: ["name"],
    rows: [["ann"]],
  });
});

test("joins two tables", () => {
  const db = new Database();
  db.createTable("a", ["id"]);
  db.createTable("b", ["a_id", "label"]);
  db.insert("a", [{ id: 1 }, { id: 2 }]);
  db.insert("b", [{ a_id: 2, label: "two" }]);
  expect(db.query("select a.id, b.label from a join b on b.a_id = a.id").rows).toEqual([
    [2, "two"],
  ]);
});
