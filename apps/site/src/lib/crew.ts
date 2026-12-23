import type { BotColor } from "@scuttle/shared/botAvatar";

import type { EyeShape, Gaze, TurnLimits } from "@/lib/gaze";

/** Faces must stay shared constants: a new object restarts the pointer watcher. */
export type Face = { readonly kind: "smiling" } | WatchingFace;

export interface WatchingFace {
  readonly kind: "watching";
  readonly shape: EyeShape;
  readonly rest: Gaze;
  readonly limits?: TurnLimits;
}

export interface CrewMember {
  readonly name: string;
  readonly color: BotColor;
  readonly face: Face;
  readonly doing: string;
}

export const AHEAD: Gaze = { x: 0, y: 0 };
const IDLE: Face = { kind: "watching", shape: { width: 11, height: 23 }, rest: AHEAD };
const SMILING: Face = { kind: "smiling" };

export const ADA: CrewMember = {
  name: "Ada",
  color: "blue",
  face: {
    kind: "watching",
    shape: { width: 11, height: 23 },
    rest: { x: -0.31, y: -0.12 },
    limits: { left: -0.42, right: -0.08 },
  },
  doing: "Leading three agents",
};

export const OTIS: CrewMember = {
  name: "Otis",
  color: "red",
  face: {
    kind: "watching",
    shape: { width: 11, height: 20 },
    rest: { x: 0.17, y: 0.1 },
    limits: { left: 0.12, right: 0.42 },
  },
  doing: "Limiting sync per device",
};

export const JUNO: CrewMember = {
  name: "Juno",
  color: "amber",
  face: SMILING,
  doing: "Done with reconnects",
};

export type Answer = "waiting" | "allowed" | "skipped";

const PIP_FACES: Readonly<Record<Answer, Face>> = {
  waiting: {
    kind: "watching",
    shape: { width: 12.5, height: 25 },
    rest: { x: 0.1, y: -0.14 },
  },
  allowed: SMILING,
  skipped: IDLE,
};

const PIP_DOING: Readonly<Record<Answer, string>> = {
  waiting: "Needs your OK",
  allowed: "Running 500 reconnects",
  skipped: "Standing by",
};

export const pipAfter = (answer: Answer): CrewMember => ({
  name: "Pip",
  color: "teal",
  face: PIP_FACES[answer],
  doing: PIP_DOING[answer],
});
