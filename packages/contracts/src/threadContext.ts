import * as Schema from "effect/Schema";

import { Thread } from "./thread.ts";

export const ClearThreadResult = Schema.Struct({
  thread: Thread,
  sessionEpoch: Schema.Number,
});
export type ClearThreadResult = typeof ClearThreadResult.Type;
