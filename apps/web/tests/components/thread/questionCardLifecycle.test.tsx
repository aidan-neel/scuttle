import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QuestionTakeover } from "../../../src/components/thread/QuestionTakeover.tsx";
import {
  forgetQuestionDraft,
  forgetResolvedQuestionDraft,
} from "../../../src/components/thread/questionDrafts.ts";

type ClientModule = typeof import("react-dom/client");

const approvalWithId = (id: string): PendingApproval => ({
  id: ApprovalId.make(id),
  threadId: ThreadId.make("thread-drafts"),
  turnId: TurnId.make("turn-drafts"),
  kind: "question",
  title: "Lunch order",
  options: [],
  status: "pending",
  createdAt: "2026-12-05T00:00:00.000Z",
  questions: [
    {
      id: "color",
      header: "Color",
      question: "Pick a color?",
      options: [
        { id: "red", label: "Red" },
        { id: "green", label: "Green" },
      ],
    },
    {
      id: "fruits",
      header: "Fruits",
      question: "Which fruits?",
      multiSelect: true,
      options: [
        { id: "apple", label: "Apple" },
        { id: "banana", label: "Banana" },
        { id: "cherry", label: "Cherry" },
      ],
    },
    {
      id: "size",
      header: "Size",
      question: "What size?",
      options: [
        { id: "small", label: "Small" },
        { id: "medium", label: "Medium" },
      ],
    },
  ],
});

const APPROVAL = approvalWithId("approval-drafts");
const OTHER = approvalWithId("approval-other");
const AUTO_ADVANCE_MS = 200;

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register({ settings: { device: { prefersReducedMotion: "reduce" } } });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  forgetQuestionDraft(APPROVAL.id);
  forgetQuestionDraft(OTHER.id);
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderTakeover = async (approval: PendingApproval = APPROVAL) => {
  const onRespond = mock(async (_approvalId: string, _input: RespondApprovalInput) => undefined);
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => {
    root?.render(
      <QuestionTakeover approval={approval} returnFocusId="composer" onRespond={onRespond} />,
    );
  });

  return { container, onRespond };
};

const leave = async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
};

const press = (key: string) =>
  act(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });

const settle = () => act(() => Bun.sleep(AUTO_ADVANCE_MS));

const find = <T extends Element = HTMLElement>(container: Element, selector: string): T => {
  const element = container.querySelector<T>(selector);
  if (element === null) throw new Error(`Nothing matches ${selector}`);

  return element;
};

const clickLabel = (container: Element, label: string) =>
  act(async () => find(container, `[aria-label="${label}"]`).click());

const checked = (container: Element) =>
  [...container.querySelectorAll('[aria-checked="true"]')].map((row) => row.textContent);

const customInput = (container: Element) =>
  find<HTMLInputElement>(container, 'input[aria-label="Custom answer"]');

const typeCustom = (container: Element, text: string) =>
  act(async () => {
    const input = customInput(container);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

const answerAll = async (container: Element) => {
  await press("2");
  await settle();
  await press("1");
  await press("3");
  await typeCustom(container, "Kiwi custom");
  await clickLabel(container, "Next question");
  await typeCustom(container, "Medium custom");
};

const nameOf = (element: Element) =>
  (element.getAttribute("aria-labelledby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ")
    .trim();

describe("question card drafts across leaving the thread", () => {
  test("restores the step, every pick, and typed answers when the card mounts again", async () => {
    const first = await renderTakeover();
    await answerAll(first.container);
    expect(first.container.textContent).toContain("Question 3 of 3");
    await leave();

    const { container } = await renderTakeover();
    expect(container.textContent).toContain("Question 3 of 3");
    expect(customInput(container).value).toBe("Medium custom");
    await clickLabel(container, "Previous question");
    expect(checked(container)).toEqual(["Apple", "Cherry"]);
    expect(customInput(container).value).toBe("Kiwi custom");
    await clickLabel(container, "Previous question");
    expect(checked(container)).toEqual(["Green"]);
  });

  test("sends the restored answers", async () => {
    const first = await renderTakeover();
    await answerAll(first.container);
    await leave();

    const { container, onRespond } = await renderTakeover();
    await act(async () => {
      const send = [...container.querySelectorAll("button")].find(
        (button) => button.textContent?.trim() === "Send answers",
      );
      send?.click();
    });
    expect(onRespond).toHaveBeenCalledWith("approval-drafts", {
      answers: {
        color: "green",
        fruits: ["apple", "cherry", "Kiwi custom"],
        size: "Medium custom",
      },
    });
  });

  test("a sent answer clears the draft, so the same request opens fresh", async () => {
    const first = await renderTakeover();
    await answerAll(first.container);
    await act(async () => {
      const send = [...first.container.querySelectorAll("button")].find(
        (button) => button.textContent?.trim() === "Send answers",
      );
      send?.click();
    });
    expect(first.onRespond).toHaveBeenCalledTimes(1);
    await leave();

    const { container } = await renderTakeover();
    expect(container.textContent).toContain("Question 1 of 3");
    expect(checked(container)).toEqual([]);
  });

  test("Skip clears the draft", async () => {
    const first = await renderTakeover();
    await press("2");
    await settle();
    await press("Escape");
    expect(first.onRespond).toHaveBeenCalledWith("approval-drafts", { dismissed: true });
    await leave();

    const { container } = await renderTakeover();
    expect(container.textContent).toContain("Question 1 of 3");
    expect(checked(container)).toEqual([]);
  });

  test("a request resolved elsewhere drops its draft", async () => {
    const first = await renderTakeover();
    await press("2");
    await settle();
    await leave();
    forgetResolvedQuestionDraft({
      kind: "approval.updated",
      approval: { ...APPROVAL, status: "resolved" },
    });

    const { container } = await renderTakeover();
    expect(first.container.isConnected).toBe(false);
    expect(container.textContent).toContain("Question 1 of 3");
    expect(checked(container)).toEqual([]);
  });

  test("a draft belongs to one request and never fills another", async () => {
    await renderTakeover();
    await press("2");
    await settle();
    await leave();

    const { container } = await renderTakeover(OTHER);
    expect(container.textContent).toContain("Question 1 of 3");
    expect(checked(container)).toEqual([]);
  });
});

describe("question card stepping", () => {
  test("updates the prompt and options in place instead of remounting them", async () => {
    const { container } = await renderTakeover();
    const prompt = find(container, "[data-question-panel] p");
    const options = find(container, '[role="radiogroup"]');
    const firstRow = find(container, '[role="radio"]');
    await press("2");
    await settle();

    expect(container.textContent).toContain("Question 2 of 3");
    expect(find(container, "[data-question-panel] p")).toBe(prompt);
    expect(prompt.textContent).toContain("Which fruits?");
    expect(options.isConnected).toBe(true);
    expect(options.getAttribute("role")).toBe("group");
    expect(find(container, '[role="checkbox"]')).toBe(firstRow);
    expect(firstRow.textContent).toContain("Apple");
  });

  test("a clicked option hands focus to the card, so Enter on the next question advances", async () => {
    const { container } = await renderTakeover();
    const green = find<HTMLButtonElement>(container, '[role="radio"]:nth-child(2)');
    green.focus();
    await act(async () => green.click());
    await settle();

    expect(container.textContent).toContain("Question 2 of 3");
    expect(document.activeElement).toBe(find(container, "[data-question-panel]"));
    await press("Enter");
    expect(container.textContent).toContain("Question 3 of 3");
    expect(checked(container)).toEqual([]);
  });

  test("names the focused card by its step and question", async () => {
    const { container } = await renderTakeover();
    const panel = find(container, "[data-question-panel]");
    expect(document.activeElement).toBe(panel);
    expect(panel.getAttribute("role")).toBe("group");
    expect(nameOf(panel)).toBe("Question 1 of 3 Pick a color?");
    await press("1");
    await settle();
    expect(nameOf(panel)).toBe("Question 2 of 3 Which fruits?Pick any");
  });
});
