import * as Schema from "effect/Schema";
import { EnvironmentBinding } from "./environment.ts";

export const CapabilitiesFeature = Schema.String;
export type CapabilitiesFeature = typeof CapabilitiesFeature.Type;

export const CAPABILITIES_PROTOCOL_VERSION = 1 as const;

export const EnvironmentCapabilities = Schema.Struct({
  protocolVersion: Schema.Literal(1),
  serverVersion: Schema.String,
  environment: Schema.NullOr(EnvironmentBinding),
  features: Schema.Array(Schema.String),
  roles: Schema.Array(Schema.String),
  roleModels: Schema.Unknown,
  providers: Schema.Array(Schema.Unknown),
  unavailableProviders: Schema.optionalKey(Schema.Array(Schema.Unknown)),
});
export type EnvironmentCapabilities = typeof EnvironmentCapabilities.Type;
