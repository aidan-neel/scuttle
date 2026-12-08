import type { OpenTunnelRequest, OpenTunnelResult, TunnelSnapshot } from "@scuttle/contracts";
import type { EnvironmentId } from "@scuttle/contracts";
import type { TunnelId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const TunnelErrorReason = Schema.Literals([
  "invalid",
  "not-found",
  "forbidden",
  "environment",
  "connect",
]);
export type TunnelErrorReason = typeof TunnelErrorReason.Type;

export class TunnelError extends Schema.TaggedError<TunnelError>()("TunnelError", {
  reason: TunnelErrorReason,
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

/** How to reach a linked environment over SSH, resolved from Scuttle Connect and device host settings. */
export interface TunnelEnvironment {
  readonly id: EnvironmentId;
  readonly name: string;
  readonly ssh: {
    readonly target: string;
    readonly port?: number;
    readonly identityFile?: string;
  };
}

export type TunnelEnvironmentResolver = (
  id: EnvironmentId,
) => Effect.Effect<TunnelEnvironment, TunnelError>;

/** Opens, deduplicates, proxies, and closes port tunnels from linked environments to this machine. */
export class TunnelService extends Context.Service<
  TunnelService,
  {
    readonly open: (input: OpenTunnelRequest) => Effect.Effect<OpenTunnelResult, TunnelError>;
    readonly list: () => Effect.Effect<ReadonlyArray<TunnelSnapshot>>;
    readonly close: (id: TunnelId) => Effect.Effect<void, TunnelError>;
    /** Forwards one HTTP request to the tunnel's loopback endpoint; `path` starts with `/`. */
    readonly proxy: (
      id: TunnelId,
      request: Request,
      path: string,
    ) => Effect.Effect<Response, TunnelError>;
  }
>()("scuttle/server/TunnelService") {}
