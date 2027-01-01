import { HandledApprovals } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { lazyDecode, requestJsonSync } from "./httpHelpers.ts";

const decodeHandled = lazyDecode(HandledApprovals);

export const readHandledApprovals = (baseUrl?: string): Promise<HandledApprovals> =>
  Effect.runPromise(requestJsonSync(baseUrl, "/api/governance/handled", undefined, decodeHandled));
