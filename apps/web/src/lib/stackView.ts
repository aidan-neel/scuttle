export const STACK_VIEWS = ["skills", "instructions", "sync", "invocations"] as const;
export type StackView = (typeof STACK_VIEWS)[number];

export interface StackSearch {
  /** Absent for the Skills view, so `/skills` links keep their meaning. */
  readonly view?: Exclude<StackView, "skills">;
}

export const parseStackSearch = (raw: Record<string, unknown>): StackSearch => {
  const view = STACK_VIEWS.find((candidate) => candidate === raw["view"]);
  return view === undefined || view === "skills" ? {} : { view };
};
