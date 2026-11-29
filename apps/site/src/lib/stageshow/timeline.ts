export interface Point {
  readonly x: number;
  readonly y: number;
}

export type Target = string | { readonly at: string; readonly x?: number; readonly y?: number };

export type TextKey<S> = { [K in keyof S]: S[K] extends string ? K : never }[keyof S];

export type Step<S> =
  | { readonly kind: "mark"; readonly beat: string }
  | { readonly kind: "wait"; readonly ms: number }
  | { readonly kind: "move"; readonly to: Target; readonly ms: number }
  | { readonly kind: "click" }
  | {
      readonly kind: "type";
      readonly key: TextKey<S>;
      readonly text: string;
      readonly msPerChar: number;
    }
  | { readonly kind: "set"; readonly patch: Partial<S> };

export interface Story<S> {
  readonly initial: S;
  readonly steps: readonly Step<S>[];
  readonly posterBeat: string;
}

export const CLICK_PRESS_MS = 90;
export const CLICK_RELEASE_MS = 110;
export const CLICK_MS = CLICK_PRESS_MS + CLICK_RELEASE_MS;

export const stepDuration = <S>(step: Step<S>): number => {
  switch (step.kind) {
    case "wait":
    case "move":
      return step.ms;
    case "click":
      return CLICK_MS;
    case "type":
      return step.text.length * step.msPerChar;
    case "mark":
    case "set":
      return 0;
  }
};

export const storyDuration = <S>(steps: readonly Step<S>[]): number =>
  steps.reduce((total, step) => total + stepDuration(step), 0);

export const applyStep = <S>(state: S, step: Step<S>): S => {
  if (step.kind === "set") return { ...state, ...step.patch };
  if (step.kind === "type") return { ...state, [step.key]: step.text };
  return state;
};

export const stateAtBeat = <S>(story: Story<S>, beat: string | null): S => {
  let state = story.initial;
  for (const step of story.steps) {
    if (step.kind === "mark" && step.beat === beat) return state;
    state = applyStep(state, step);
  }
  if (beat !== null) {
    throw new Error(`The story has no "${beat}" mark. Add { kind: "mark", beat: "${beat}" }.`);
  }
  return state;
};

export const posterOf = <S>(story: Story<S>): S => stateAtBeat(story, story.posterBeat);

export const beatsOf = <S>(steps: readonly Step<S>[]): readonly string[] =>
  steps.flatMap((step) => (step.kind === "mark" ? [step.beat] : []));
