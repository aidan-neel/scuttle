import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

export class Clock extends Context.Service<Clock, { readonly now: () => number }>()(
  "scuttle/cloud/Clock",
) {}

export const liveLayer = Layer.succeed(Clock)(Clock.of({ now: () => Date.now() }));
