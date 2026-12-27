import * as Schema from "effect/Schema";

const Bounded = (max: number) => Schema.String.check(Schema.isBetweenLength(1, max));

export const HatchConnectInput = Schema.Struct({ address: Bounded(500) });
export type HatchConnectInput = typeof HatchConnectInput.Type;

/** A DNS label, because hatch also uses it as the machine's SSH user. */
export const HatchMachineName = Bounded(63).check(
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/),
);

export const HatchMachineInput = Schema.Struct({
  name: HatchMachineName,
  size: Schema.optionalKey(Bounded(100)),
  repo: Schema.optionalKey(Bounded(2048)),
});
export type HatchMachineInput = typeof HatchMachineInput.Type;

export const HatchSizeList = Schema.Struct({
  sizes: Schema.Array(
    Schema.Struct({ name: Schema.String, cpu: Schema.String, memory: Schema.String }),
  ),
  defaultSize: Schema.String,
});
export type HatchSizeList = typeof HatchSizeList.Type;

/** The machine being made. Once it is ready it is a saved SSH host and no longer listed here. */
export const HatchMachine = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("creating"),
    name: Schema.String,
    progress: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("failed"), name: Schema.String, message: Schema.String }),
]);
export type HatchMachine = typeof HatchMachine.Type;

export const HatchStatus = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("disconnected"),
    /** Why the last attempt to connect ended. */
    error: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("approving"),
    address: Schema.String,
    userCode: Schema.String,
    approvalUrl: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("connected"),
    address: Schema.String,
    user: Schema.String,
    machine: Schema.NullOr(HatchMachine),
  }),
  Schema.Struct({
    kind: Schema.Literal("expired"),
    address: Schema.String,
    error: Schema.NullOr(Schema.String),
  }),
]);
export type HatchStatus = typeof HatchStatus.Type;
