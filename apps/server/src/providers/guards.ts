import type { ApprovalOption } from "@scuttle/contracts";

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const parseQuestionOptions = (raw: unknown): ApprovalOption[] =>
  (Array.isArray(raw) ? raw : []).flatMap((option) => {
    if (!isObject(option)) return [];
    const label = asString(option.label);
    if (!label) return [];
    const description = asString(option.description);
    return [{ id: label, label, ...(description !== undefined ? { description } : {}) }];
  });
