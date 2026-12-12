import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as motion from "motion/react";
import { act, type ReactNode, useRef } from "react";
import type { Root } from "react-dom/client";
import {
  QuestionTakeover,
  useComposerTakeover,
} from "../../../src/components/thread/QuestionTakeover.tsx";
import { forgetQuestionDraft } from "../../../src/components/thread/questionDrafts.ts";
import { questionHint } from "../../../src/components/thread/QuestionWizard.tsx";

type ClientModule = typeof import("react-dom/client");

const APPROVAL: PendingApproval = {
  id: ApprovalId.make("approval-1"),
  threadId: ThreadId.make("thread-1"),
  turnId: TurnId.make("turn-1"),
  kind: "question",
  title: "Retry policy",
  options: [],
  status: "pending",
  createdAt: "2026-12-04T00:00:00.000Z",
  questions: [
    {
      id: "scope",
      header: "Scope",
      question: "Which sync should the retry policy cover?",
      options: [
        { id: "thread", label: "Thread sync only", description: "Leaves issue sync alone." },
        { id: "all", label: "Everything" },
      ],
    },
    {
      id: "cap",
      header: "Retry cap",
      question: "How long should a failed sync keep retrying?",
      options: [
        { id: "30s", label: "30 seconds" },
        { id: "2m", label: "2 minutes" },
        { id: "forever", label: "Until reconnect" },
      ],
    },
    {
      id: "surfaces",
      header: "Surfaces",
      question: "Where should a paused sync show up?",
      multiSelect: true,
      options: [
        { id: "dot", label: "Sidebar status dot" },
        { id: "header", label: "Thread header" },
        { id: "tray", label: "Desktop tray" },
      ],
    },
  ],
};

const AUTO_ADVANCE_MS = 200;

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = true;
  GlobalRegistrator.register({ settings: { device: { prefersReducedMotion: "reduce" } } });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  forgetQuestionDraft(APPROVAL.id);
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderTakeover = async (
  approval: PendingApproval = APPROVAL,
  onStop: (() => void) | undefined = undefined,
) => {
  const onRespond = mock(async (_approvalId: string, _input: RespondApprovalInput) => undefined);
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => {
    root?.render(
      <QuestionTakeover
        approval={approval}
        returnFocusId="composer"
        onRespond={onRespond}
        onStop={onStop}
      />,
    );
  });
  return { container, onRespond };
};

const onlyQuestion = (index: number): PendingApproval => {
  const question = APPROVAL.questions?.[index];
  if (question === undefined) throw new Error(`Fixture needs question ${index}`);
  return { ...APPROVAL, questions: [question] };
};

const press = (key: string, target: EventTarget = document.body) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });

const settle = () => act(() => Bun.sleep(AUTO_ADVANCE_MS));

const find = <T extends Element = HTMLElement>(container: Element, selector: string): T => {
  const element = container.querySelector<T>(selector);
  if (element === null) throw new Error(`Nothing matches ${selector}`);
  return element;
};

const buttonNamed = (container: Element, label: string) => {
  const match = [...container.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === label,
  );
  if (match === undefined) throw new Error(`No button labelled "${label}"`);
  return match;
};

const checked = (container: Element) =>
  [...container.querySelectorAll('[aria-checked="true"]')].map((row) => row.textContent);

const typeCustom = (container: Element, text: string) =>
  act(async () => {
    const input = find<HTMLInputElement>(container, 'input[aria-label="Custom answer"]');
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setValue?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("question takeover card", () => {
  test("opens on the first question with a progress count, keycaps, and the key hint", async () => {
    const { container } = await renderTakeover();
    const section = find(container, 'section[aria-label="Question from the agent"]');
    expect(section.textContent).toContain("Needs you");
    expect(section.textContent).toContain("Question 1 of 3");
    expect(section.textContent).toContain("Scope");
    expect(section.textContent).toContain("Which sync should the retry policy cover?");
    expect(section.textContent).toContain("1–2 to pick · Enter for next");
    const rows = [...section.querySelectorAll('[role="radio"]')];
    expect(rows.map((row) => row.getAttribute("aria-keyshortcuts"))).toEqual(["1", "2"]);
    expect(rows.map((row) => row.querySelector("[data-question-keycap]")?.textContent)).toEqual([
      "1",
      "2",
    ]);
    expect(find(section, "[data-question-panel]")).toBe(document.activeElement as HTMLElement);
  });

  test("a number key picks a radio option and moves to the next question", async () => {
    const { container } = await renderTakeover();
    await press("1");
    expect(checked(container)).toEqual(["Thread sync onlyLeaves issue sync alone."]);
    expect(find(container, '[aria-checked="true"] [data-question-mark]').dataset.questionMark).toBe(
      "radio",
    );
    await settle();
    expect(container.textContent).toContain("Question 2 of 3");
    expect(container.textContent).toContain("1–3 to pick");
  });

  test("arrow keys and the step buttons move between questions and keep the picks", async () => {
    const { container } = await renderTakeover();
    await press("2");
    await settle();
    await press("ArrowLeft");
    expect(container.textContent).toContain("Question 1 of 3");
    expect(checked(container)).toEqual(["Everything"]);
    await act(async () => find(container, '[aria-label="Next question"]').click());
    expect(container.textContent).toContain("Question 2 of 3");
    const steps = [...container.querySelectorAll('nav[aria-label="Question steps"] button')];
    expect(steps.map((step) => step.getAttribute("aria-current"))).toEqual([null, "step", null]);
    expect(steps[0]?.getAttribute("aria-label")).toBe("Question 1, answered");
  });

  test("a multi-select question toggles checkboxes and counts a typed answer", async () => {
    const { container } = await renderTakeover();
    await press("1");
    await settle();
    await press("2");
    await settle();
    expect(container.textContent).toContain("Pick any");
    await press("1");
    await press("2");
    await press("1");
    await press("1");
    expect(checked(container)).toEqual(["Sidebar status dot", "Thread header"]);
    expect(find(container, '[aria-checked="true"] [data-question-mark]').dataset.questionMark).toBe(
      "checkbox",
    );
    await typeCustom(container, "only after the third failed attempt");
    expect(find(container, "footer").textContent).toContain("2 picked + your own · Enter sends");
  });

  test("Send answers submits every answer through the respond API", async () => {
    const { container, onRespond } = await renderTakeover();
    await press("1");
    await settle();
    await press("2");
    await settle();
    expect(buttonNamed(container, "Send answers").disabled).toBe(true);
    await press("2");
    await typeCustom(container, "  after three failures ");
    await act(async () => buttonNamed(container, "Send answers").click());
    expect(onRespond).toHaveBeenCalledTimes(1);
    expect(onRespond).toHaveBeenCalledWith("approval-1", {
      answers: { scope: "thread", cap: "2m", surfaces: ["header", "after three failures"] },
    });
  });

  test("Enter in the answer field advances, then sends from the last question", async () => {
    const { container, onRespond } = await renderTakeover();
    for (const answer of ["threads", "five minutes", "nowhere"]) {
      await typeCustom(container, answer);
      await press("Enter", find(container, 'input[aria-label="Custom answer"]'));
    }
    expect(onRespond).toHaveBeenCalledWith("approval-1", {
      answers: { scope: "threads", cap: "five minutes", surfaces: ["nowhere"] },
    });
  });

  test("typing a digit in the answer field does not pick an option", async () => {
    const { container } = await renderTakeover();
    await press("1", find(container, 'input[aria-label="Custom answer"]'));
    expect(checked(container)).toEqual([]);
  });

  test("Enter from a typed answer hands the keys back so a digit picks on the next question", async () => {
    const { container } = await renderTakeover();
    await press("1");
    await settle();
    const field = find<HTMLInputElement>(container, 'input[aria-label="Custom answer"]');
    await act(async () => field.focus());
    await typeCustom(container, "teal");
    await press("Enter", field);
    expect(container.textContent).toContain("Question 3 of 3");
    const panel = find(container, "[data-question-panel]");
    expect(document.activeElement).toBe(panel);
    await press("2", panel);
    expect(checked(container)).toEqual(["Thread header"]);
    expect(field.value).toBe("");
  });

  test("Enter from a typed answer keeps the field when the next question has a typed draft", async () => {
    const { container } = await renderTakeover();
    const field = find<HTMLInputElement>(container, 'input[aria-label="Custom answer"]');
    await act(async () => find(container, '[aria-label="Question 2"]').click());
    await typeCustom(container, "five minutes");
    await act(async () => find(container, '[aria-label="Question 1"]').click());
    await act(async () => field.focus());
    await typeCustom(container, "threads");
    await press("Enter", field);
    expect(container.textContent).toContain("Question 2 of 3");
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("five minutes");
  });

  test("Enter from a typed answer keeps the field when the next question has no options", async () => {
    const [first, second] = APPROVAL.questions ?? [];
    if (first === undefined || second === undefined) throw new Error("Fixture needs questions");
    const { container } = await renderTakeover({
      ...APPROVAL,
      questions: [first, { ...second, options: [] }],
    });
    const field = find<HTMLInputElement>(container, 'input[aria-label="Custom answer"]');
    await act(async () => field.focus());
    await typeCustom(container, "threads");
    await press("Enter", field);
    expect(container.textContent).toContain("Question 2 of 2");
    expect(document.activeElement).toBe(field);
  });

  test("Enter on the last question jumps back to the first unanswered one", async () => {
    const { container, onRespond } = await renderTakeover();
    await act(async () => find(container, '[aria-label="Question 3"]').click());
    await press("1");
    await press("Enter");
    expect(onRespond).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Question 1 of 3");
  });

  test("Escape, the Dismiss button, and the close button dismiss the question", async () => {
    const first = await renderTakeover();
    await press("Escape");
    expect(first.onRespond).toHaveBeenCalledWith("approval-1", { dismissed: true });
    await act(async () => root?.unmount());

    const second = await renderTakeover();
    await act(async () => buttonNamed(second.container, "DismissEsc").click());
    expect(second.onRespond).toHaveBeenCalledWith("approval-1", { dismissed: true });
    await act(async () => root?.unmount());

    const third = await renderTakeover();
    expect(find(third.container, '[aria-label="Dismiss question"]')).toBeDefined();
    await act(async () => find(third.container, '[aria-label="Dismiss question"]').click());
    expect(third.onRespond).toHaveBeenCalledWith("approval-1", { dismissed: true });
  });

  test("an option whose description repeats its label shows the label once", async () => {
    const { container } = await renderTakeover({
      ...APPROVAL,
      questions: [
        {
          id: "fruit",
          question: "Which fruit?",
          options: [
            { id: "apple", label: "Apple", description: " apple " },
            { id: "pear", label: "Pear", description: "A softer pick." },
          ],
        },
      ],
    });
    const rows = [...container.querySelectorAll('[role="radio"]')];
    expect(rows.map((row) => row.textContent)).toEqual(["1Apple", "2PearA softer pick."]);
  });

  test("a single question offers Send answer with no step controls", async () => {
    const { container, onRespond } = await renderTakeover(onlyQuestion(0));
    expect(container.querySelector('nav[aria-label="Question steps"]')).toBeNull();
    expect(container.querySelector('[aria-label="Next question"]')).toBeNull();
    expect(find(container, "footer").textContent).toContain("1–2 to pick · Enter sends");
    await press("2");
    await act(async () => buttonNamed(container, "Send answer").click());
    expect(onRespond).toHaveBeenCalledWith("approval-1", { answers: { scope: "all" } });
  });
});

describe("the takeover inside the composer card", () => {
  test("keeps Stop beside the send button while the turn runs", async () => {
    const onStop = mock(() => undefined);
    const { container } = await renderTakeover(APPROVAL, onStop);
    const buttons = [...find(container, "footer").querySelectorAll("button")];
    expect(
      buttons.map((button) => button.getAttribute("aria-label") ?? button.textContent),
    ).toEqual(["DismissEsc", "Stop running turn", "Next"]);
    await act(async () => buttons[1]?.click());
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  test("shows no Stop when the host has no running turn to stop", async () => {
    const { container } = await renderTakeover();
    expect(container.querySelector('[aria-label="Stop running turn"]')).toBeNull();
  });

  test("puts the typed answer in its own row after the options and marks it chosen", async () => {
    const { container } = await renderTakeover(onlyQuestion(0));
    const input = find<HTMLInputElement>(container, 'input[aria-label="Custom answer"]');
    expect(input.closest('[role="radiogroup"]')).toBeNull();
    const row = find(container, "[data-question-custom]");
    expect(row.dataset.questionCustom).toBe("idle");
    expect(row.querySelector("[data-question-mark]")).toBeNull();
    await press("2");
    await typeCustom(container, "9000");
    expect(checked(container)).toEqual([]);
    expect(row.dataset.questionCustom).toBe("chosen");
    expect(find(row, "[data-question-mark]").dataset.questionMark).toBe("radio");
  });

  test("leaves Send answer secondary until every question has an answer", async () => {
    const { container } = await renderTakeover(onlyQuestion(0));
    const send = buttonNamed(container, "Send answer");
    expect(send.disabled).toBe(true);
    expect(send.dataset.variant).toBe("secondary");
    await press("1");
    expect(send.disabled).toBe(false);
    expect(send.dataset.variant).toBe("primary");
  });
});

describe("a question that lands mid-draft", () => {
  const typeDraft = () => {
    const draft = document.createElement("input");
    draft.value = "keep this draft 2";
    document.body.append(draft);
    draft.focus();
    return draft;
  };

  test("does not read the next digit as a pick, and says the draft is kept", async () => {
    typeDraft();
    const { container, onRespond } = await renderTakeover();
    await press("2");
    await press("Escape");
    expect(checked(container)).toEqual([]);
    expect(onRespond).not.toHaveBeenCalled();
    expect(find(container, "footer").textContent).toContain("Your draft is kept");
  });

  test("answers by key once the card is clicked", async () => {
    typeDraft();
    const { container } = await renderTakeover();
    const panel = find(container, "[data-question-panel]");
    await act(async () => panel.focus());
    await press("2", panel);
    expect(checked(container)).toEqual(["Everything"]);
    expect(find(container, "footer").textContent).not.toContain("Your draft is kept");
  });
});

describe("questionHint", () => {
  const base = { optionCount: 3, multi: false, picked: 0, custom: false, isLast: false };

  test("names the pick keys and what Enter does", () => {
    expect(questionHint(base)).toBe("1–3 to pick · Enter for next");
    expect(questionHint({ ...base, isLast: true })).toBe("1–3 to pick · Enter sends");
    expect(questionHint({ ...base, optionCount: 1 })).toBe("1 to pick · Enter for next");
    expect(questionHint({ ...base, optionCount: 12 })).toBe("1–9 to pick · Enter for next");
  });

  test("drops the pick keys for a typed answer or a question with no options", () => {
    expect(questionHint({ ...base, custom: true })).toBe("Enter for next");
    expect(questionHint({ ...base, optionCount: 0, isLast: true })).toBe("Enter sends");
  });

  test("counts multi-select picks and a typed answer", () => {
    const multi = { ...base, multi: true, isLast: true };
    expect(questionHint({ ...multi, picked: 2 })).toBe("2 picked · Enter sends");
    expect(questionHint({ ...multi, picked: 2, custom: true })).toBe(
      "2 picked + your own · Enter sends",
    );
    expect(questionHint(multi)).toBe("1–3 to pick · Enter sends");
  });
});

function TakeoverHost({ takeover }: { readonly takeover: ReactNode }) {
  const form = useRef<HTMLFormElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const { bodyLeaving } = useComposerTakeover(form, input, takeover);
  return (
    <form ref={form} data-body-leaving={bodyLeaving}>
      <input ref={input} aria-label="Draft" />
      <div data-question-panel="">
        <button type="button">Send answer</button>
      </div>
    </form>
  );
}

describe("composer takeover release", () => {
  test("hands focus back to the draft when it was left inside the exiting question", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
    await act(async () => root?.render(<TakeoverHost takeover={<span key="q1" />} />));
    find(container, "[data-question-panel] button").focus();

    await act(async () => root?.render(<TakeoverHost takeover={null} />));

    expect(document.activeElement).toBe(find(container, 'input[aria-label="Draft"]'));
  });

  test("keeps the draft body on screen while it fades out under a new takeover", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
    await act(async () => root?.render(<TakeoverHost takeover={null} />));
    await act(async () => root?.render(<TakeoverHost takeover={<span key="q1" />} />));

    expect(find(container, "form").dataset.bodyLeaving).toBe("true");
  });
});
