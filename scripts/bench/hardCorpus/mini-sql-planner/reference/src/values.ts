import type { Value } from "./ast.ts";
import { SqlError } from "./lexer.ts";

export type Row = ReadonlyArray<Value>;

/** A hashable key that keeps values of different types apart (1, "1" and true never collide). */
export const keyOfValues = (values: ReadonlyArray<Value>): string => JSON.stringify(values);

const typeName = (v: Value) => (v === null ? "null" : typeof v);

/** Orders two non-NULL values of the same type; mixing types is an error. */
export const compareValues = (a: Exclude<Value, null>, b: Exclude<Value, null>): number => {
  if (typeof a !== typeof b)
    throw new SqlError(`cannot compare ${typeName(a)} with ${typeName(b)}`);
  return a < b ? -1 : a > b ? 1 : 0;
};

/** SQL equality: NULL when either side is NULL. */
export const sqlEquals = (a: Value, b: Value): boolean | null => {
  if (a === null || b === null) return null;
  return typeof a === typeof b && a === b;
};

export const toNumber = (v: Exclude<Value, null>, op: string): number => {
  if (typeof v !== "number") throw new SqlError(`operator ${op} needs numbers, got ${typeName(v)}`);
  return v;
};

export const arithmetic = (op: string, a: Value, b: Value): Value => {
  if (a === null || b === null) return null;
  const x = toNumber(a, op);
  const y = toNumber(b, op);
  switch (op) {
    case "+":
      return x + y;
    case "-":
      return x - y;
    case "*":
      return x * y;
    case "/":
      if (y === 0) throw new SqlError("division by zero");
      return x / y;
    default:
      if (y === 0) throw new SqlError("division by zero");
      return x % y;
  }
};

/** Three-valued AND / OR. */
export const logical = (op: "and" | "or", a: Value, b: Value): boolean | null => {
  const truth = (v: Value) => (v === null ? null : v === true);
  const x = truth(a);
  const y = truth(b);
  if (op === "and") {
    if (x === false || y === false) return false;
    return x === null || y === null ? null : true;
  }
  if (x === true || y === true) return true;
  return x === null || y === null ? null : false;
};

/** Membership with SQL NULL rules: a miss against a set holding NULL is unknown, not false. */
export const membership = (
  value: Value,
  keys: ReadonlySet<string>,
  hasNull: boolean,
  size: number,
): boolean | null => {
  if (size === 0) return false;
  if (value === null) return null;
  if (keys.has(keyOfValues([value]))) return true;
  return hasNull ? null : false;
};

export const checkValue = (v: unknown, where: string): Value => {
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  throw new SqlError(`${where}: unsupported value ${String(v)}`);
};
