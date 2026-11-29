import type { Step, Story, Target } from "@/lib/stageshow/timeline";

export type DemoView = "home" | "thread";

export interface DemoState {
  readonly view: DemoView;
  readonly draft: string;
  readonly threadRow: boolean;
  readonly working: boolean;
  readonly tools: number;
  readonly diff: boolean;
  readonly answer: number;
  readonly checkpoint: boolean;
  readonly pane: boolean;
  readonly checksPassed: boolean;
}

export const PROMPT = "Add a token-bucket rate limit to sync routes";

export const ANSWER =
  "Added a per-client token bucket in front of the sync routes. Requests over the limit now get a 429 with Retry-After, and the new tests pass.";

export const ANSWER_WORDS = ANSWER.split(" ").length;

export const INITIAL: DemoState = {
  answer: 0,
  checkpoint: false,
  checksPassed: false,
  diff: false,
  draft: "",
  pane: false,
  threadRow: false,
  tools: 0,
  view: "home",
  working: false,
};

export const BEATS = ["home", "prompt", "work", "payoff", "reset"] as const;

const set = (patch: Partial<DemoState>): Step<DemoState> => ({ kind: "set", patch });
const wait = (ms: number): Step<DemoState> => ({ kind: "wait", ms });
const mark = (beat: (typeof BEATS)[number]): Step<DemoState> => ({ beat, kind: "mark" });
const click: Step<DemoState> = { kind: "click" };
const move = (to: Target, ms: number): Step<DemoState> => ({ kind: "move", ms, to });

export const REST: Target = { at: "canvas", x: 0.68, y: 0.78 };

export const STEPS: readonly Step<DemoState>[] = [
  mark("home"),
  wait(900),

  mark("prompt"),
  move({ at: "composer-input", x: 0.3, y: 0.5 }, 700),
  click,
  { key: "draft", kind: "type", msPerChar: 30, text: PROMPT },
  wait(250),
  move({ at: "send", x: 0.5, y: 0.62 }, 450),
  click,
  set({ draft: "", threadRow: true, view: "thread", working: true }),

  mark("work"),
  wait(500),
  set({ tools: 1 }),
  wait(550),
  set({ tools: 2 }),
  wait(450),
  set({ diff: true }),
  wait(850),
  set({ tools: 3 }),
  wait(600),
  set({ answer: 9, working: false }),
  wait(170),
  set({ answer: 18 }),
  wait(170),
  set({ answer: ANSWER_WORDS }),
  wait(260),
  set({ checkpoint: true }),
  wait(300),

  mark("payoff"),
  move({ at: "changes-pill", x: 0.1, y: 0.6 }, 650),
  click,
  set({ pane: true }),
  wait(750),
  set({ checksPassed: true }),
  wait(2500),

  mark("reset"),
  move({ at: "settle-thread", x: 0.5, y: 0.5 }, 750),
  wait(150),
  click,
  set({ pane: false, threadRow: false }),
  wait(350),
  move({ at: "new-thread", x: 0.55, y: 0.6 }, 500),
  click,
  set(INITIAL),
  move(REST, 600),
  wait(250),
];

export const DEMO_STORY: Story<DemoState> = {
  initial: INITIAL,
  posterBeat: "reset",
  steps: STEPS,
};
