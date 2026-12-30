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

export const environmentId = {
  type: ["string", "null"],
  minLength: 1,
  maxLength: 64,
  description:
    "Run on any linked machine from scuttle_environment_links. Omit or pass null to run on this machine, your default. Remote tasks automatically use the machine recorded by their local delegationId.",
};
