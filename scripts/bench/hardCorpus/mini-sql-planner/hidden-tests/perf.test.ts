import { describe, expect, test } from "bun:test";
import { Database } from "../src/index.ts";
import { rows } from "./fixture.ts";

describe("join performance", () => {
  const big = (n: number) => {
    const db = new Database();
    db.createTable("l", ["id", "k", "v"]);
    db.createTable("r", ["id", "k", "w"]);
    db.insert(
      "l",
      Array.from({ length: n }, (_, i) => ({ id: i, k: i % 5_000, v: i })),
    );
    db.insert(
      "r",
      Array.from({ length: n }, (_, i) => ({
        id: i,
        k: (i * 7) % 5_000,
        w: i % 3 === 0 ? null : i,
      })),
    );
    return db;
  };

  const expectedJoinCount = (n: number) => {
    const right = new Map<number, number>();
    for (let i = 0; i < n; i++)
      if (i % 3 !== 0) right.set((i * 7) % 5_000, (right.get((i * 7) % 5_000) ?? 0) + 1);
    let count = 0;
    for (let i = 0; i < n; i++) count += right.get(i % 5_000) ?? 0;
    return count;
  };

  test("an equi-join of two 6k-row tables finishes well under the time budget", () => {
    const db = big(6_000);
    const started = performance.now();
    const [[count]] = rows(
      db,
      "select count(*) from l join r on r.k = l.k where r.w is not null",
    ) as [[number]];
    expect(performance.now() - started).toBeLessThan(750);
    expect(count).toBe(expectedJoinCount(6_000));
  });

  test("a large LEFT JOIN with a NULL-rejecting ON filter keeps every left row", () => {
    const db = big(6_000);
    const started = performance.now();
    const [[total, matched]] = rows(
      db,
      "select count(*), count(r.id) from l left join r on r.k = l.k and r.w > 100",
    ) as [[number, number]];
    expect(performance.now() - started).toBeLessThan(750);
    expect(total).toBeGreaterThanOrEqual(6_000);
    expect(matched).toBeLessThan(total);
  });

  test("an uncorrelated IN subquery over 6k rows is evaluated once", () => {
    const db = big(6_000);
    const started = performance.now();
    const [[count]] = rows(
      db,
      "select count(*) from l where k in (select k from r where w is not null)",
    ) as [[number]];
    expect(performance.now() - started).toBeLessThan(750);
    expect(count).toBeGreaterThan(0);
  });
});
