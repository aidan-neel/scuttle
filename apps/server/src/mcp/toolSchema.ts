import { omitUndefined } from "@scuttle/shared/object";

export const s = { type: "string" };

export const str = (maxLength?: number, minLength?: number) => ({
  ...s,
  ...omitUndefined({ minLength, maxLength }),
});

export const keyProp = str(120, 1);
export const labelProp = str(200);

export const arr = (items: unknown, maxItems: number) => ({ type: "array", maxItems, items });

export const obj = (
  properties: Record<string, unknown>,
  required: ReadonlyArray<string>,
  description?: string,
) => ({
  type: "object",
  ...(description ? { description } : {}),
  properties,
  required,
});
