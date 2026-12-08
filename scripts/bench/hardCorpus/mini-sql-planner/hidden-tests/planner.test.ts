import { describe, expect, test } from "bun:test";
import type { PlanNode } from "../src/index.ts";
import { rows, shop } from "./fixture.ts";

const find = (node: PlanNode, op: string): PlanNode[] => [
  ...(node.op === op ? [node] : []),
  ...node.children.flatMap((child) => find(child, op)),
];

const scansUnder = (node: PlanNode): string[] => find(node, "Scan").map((s) => s.table!);

describe("predicate pushdown", () => {
  test("single-table WHERE predicates of an inner join filter below the join", () => {
    const db = shop();
    const plan = db.explain(
      "select * from customers c join orders o on o.customer_id = c.id where c.city = 'london' and o.total > 10",
    );
    const [join] = find(plan, "Join");
    expect(join).toBeDefined();
    const filters = find(join!, "Filter");
    expect(filters.map((f) => scansUnder(f)).sort()).toEqual([["customers"], ["orders"]]);
    expect(
      rows(
        db,
        "select o.id from customers c join orders o on o.customer_id = c.id where c.city = 'london' and o.total > 10 order by o.id",
      ),
    ).toEqual([[10], [11]]);
  });

  test("a WHERE predicate on the null-supplying side of a LEFT JOIN stays above the join", () => {
    const db = shop();
    const plan = db.explain(
      "select * from customers c left join orders o on o.customer_id = c.id where o.total is null",
    );
    const [join] = find(plan, "Join");
    expect(join!.kind).toBe("left");
    expect(find(join!, "Filter").filter((f) => scansUnder(f).includes("orders"))).toEqual([]);
  });

  test("a WHERE predicate on the preserved side of a LEFT JOIN is pushed to its scan", () => {
    const db = shop();
    const plan = db.explain(
      "select * from customers c left join orders o on o.customer_id = c.id where c.city = 'paris'",
    );
    const [join] = find(plan, "Join");
    const pushed = find(join!, "Filter").filter((f) => scansUnder(f).join() === "customers");
    expect(pushed).toHaveLength(1);
  });

  test("explain names each scanned table once and runs nothing", () => {
    const db = shop();
    const plan = db.explain(
      "select c.city, count(*) from customers c join orders o on o.customer_id = c.id group by c.city having count(*) > 1 order by 2 limit 1",
    );
    expect(scansUnder(plan).sort()).toEqual(["customers", "orders"]);
    expect(find(plan, "Aggregate")).toHaveLength(1);
    expect(find(plan, "Limit")).toHaveLength(1);
    expect(() => db.explain("select (select 1 / 0)")).not.toThrow();
  });
});
