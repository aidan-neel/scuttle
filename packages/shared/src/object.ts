type DefinedProps<T> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] };
type OptionalProps<T> = {
  [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined>;
};

export type OmitUndefined<T> = DefinedProps<T> & OptionalProps<T>;

/**
 * Drops keys whose value is `undefined`, so optional fields can be passed straight through
 * under `exactOptionalPropertyTypes` without a conditional spread per field.
 */
export const omitUndefined = <T extends object>(value: T): OmitUndefined<T> => {
  const result: Record<string, unknown> = {};
  for (const key in value) {
    if (value[key] !== undefined) result[key] = value[key];
  }
  return result as OmitUndefined<T>;
};
