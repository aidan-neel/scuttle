import * as Schema from "effect/Schema";

/** A text file read from a thread's checkout for the read-only file viewer. */
export const CheckoutFile = Schema.Struct({
  path: Schema.String,
  content: Schema.String,
  sizeBytes: Schema.Number,
  truncated: Schema.Boolean,
});
export type CheckoutFile = typeof CheckoutFile.Type;
