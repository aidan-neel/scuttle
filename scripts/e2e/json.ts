export type JsonRecord = Readonly<Record<string, unknown>>;

export const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export class JsonShapeError extends Error {
  override readonly name = "JsonShapeError";
}

export const asRecord = (value: unknown, context: string): JsonRecord => {
  if (!isRecord(value)) throw new JsonShapeError(`${context}: expected object`);
  return value;
};

export const asArray = (value: unknown, context: string): ReadonlyArray<unknown> => {
  if (!Array.isArray(value)) throw new JsonShapeError(`${context}: expected array`);
  return value;
};

export const getString = (record: JsonRecord, key: string, context = "value"): string => {
  const value = record[key];
  if (typeof value !== "string") throw new JsonShapeError(`${context}.${key}: expected string`);
  return value;
};

export const optString = (record: JsonRecord, key: string): string | undefined => {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
};

export const getNumber = (record: JsonRecord, key: string, context = "value"): number => {
  const value = record[key];
  if (typeof value !== "number") throw new JsonShapeError(`${context}.${key}: expected number`);
  return value;
};

export const getRecord = (record: JsonRecord, key: string, context = "value"): JsonRecord =>
  asRecord(record[key], `${context}.${key}`);

export const getArray = (
  record: JsonRecord,
  key: string,
  context = "value",
): ReadonlyArray<unknown> => asArray(record[key], `${context}.${key}`);

export const records = (value: unknown, context: string): ReadonlyArray<JsonRecord> =>
  asArray(value, context).map((item, index) => asRecord(item, `${context}[${index}]`));

export const asBoolean = (value: unknown, context: string): boolean => {
  if (typeof value !== "boolean") throw new JsonShapeError(`${context}: expected boolean`);
  return value;
};

export const asNumber = (value: unknown, context: string): number => {
  if (typeof value !== "number") throw new JsonShapeError(`${context}: expected number`);
  return value;
};

export const asString = (value: unknown, context: string): string => {
  if (typeof value !== "string") throw new JsonShapeError(`${context}: expected string`);
  return value;
};

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const asRect = (value: unknown, context: string): Rect => {
  const record = asRecord(value, context);
  return {
    x: getNumber(record, "x", context),
    y: getNumber(record, "y", context),
    width: getNumber(record, "width", context),
    height: getNumber(record, "height", context),
  };
};
