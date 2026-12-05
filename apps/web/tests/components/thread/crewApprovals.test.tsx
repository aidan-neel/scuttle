import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { CrewApproval, PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { AgentDelegationId, ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import {
  CrewApprovalList,
  crewApprovalsHeading,
} from "../../../src/components/thread/CrewApprovalsPanel.tsx";

type ClientModule = typeof import("react-dom/client");

const AT = "2026-12-03T00:00:00.000Z";
const CHILD_THREAD = ThreadId.make("worker-thread");

const crewItem = (
  approval: Omit<Partial<PendingApproval>, "id"> & { readonly id: string },
): CrewApproval => ({
  approval: {
    threadId: CHILD_THREAD,
    turnId: TurnId.make("worker-turn"),
    kind: "permission",
    title: "Run bun test",
    options: [],
    status: "pending",
    createdAt: AT,
    ...approval,
    id: ApprovalId.make(approval.id),
  },
  delegationId: AgentDelegationId.make("delegation-1"),
  childThreadId: CHILD_THREAD,
  key: "SIVI-3",
  title: "Fix the flaky tests",
});

const permission = crewItem({
  id: "permission-1",
  title: "Run rm -rf build",
  description: "The worker wants to clear the build folder.",
  command: "rm -rf build",
  options: [
    { id: "allow", label: "Approve" },
    { id: "allow-always", label: "Allow always" },
    { id: "reject", label: "Deny" },
  ],
});

const question = crewItem({
  id: "question-1",
  kind: "question",
  title: "Pick a provider",
  questions: [
    {
      id: "provider",
      question: "Which auth provider should I wire up?",
      options: [
        { id: "github", label: "Sign in with GitHub" },
        { id: "magic", label: "Magic link" },
      ],
    },
  ],
});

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
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderList = async (approvals: ReadonlyArray<CrewApproval>) => {
  const onRespond = mock(
    async (_childThreadId: string, _approvalId: string, _input: RespondApprovalInput) => undefined,
  );
  const onOpenWorker = mock((_childThreadId: string) => undefined);
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => {
    root?.render(
      <CrewApprovalList
        approvals={approvals}
        returnFocusId="composer-parent"
        onRespond={onRespond}
        onOpenWorker={onOpenWorker}
      />,
    );
  });
  return { container, onRespond, onOpenWorker };
};

const buttonNamed = (container: HTMLElement, label: string): HTMLButtonElement => {
  const match = [...container.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === label,
  );
  if (match === undefined) throw new Error(`No button labelled "${label}" was rendered`);
  return match;
};

const click = (element: HTMLElement) =>
  act(async () => {
    element.click();
  });

describe("CrewApprovalList", () => {
  test("shows a worker's permission request with its real prompt and every option", async () => {
    const { container } = await renderList([permission]);
    const text = container.textContent ?? "";
    expect(text).toContain("A subagent needs your approval");
    expect(text).toContain("SIVI-3 · Fix the flaky tests");
    expect(text).toContain("needs approval");
    expect(text).toContain("The worker wants to clear the build folder.");
    expect(text).toContain("rm -rf build");
    for (const label of ["Approve", "Allow always", "Deny"]) buttonNamed(container, label);
    expect(text).not.toContain("Answer in thread");
  });

  test("resolves the worker's permission in place when an option is clicked", async () => {
    const { container, onRespond, onOpenWorker } = await renderList([permission]);
    await click(buttonNamed(container, "Allow always"));
    expect(onRespond).toHaveBeenCalledTimes(1);
    expect(onRespond).toHaveBeenCalledWith(CHILD_THREAD, "permission-1", {
      optionId: "allow-always",
    });
    expect(onOpenWorker).not.toHaveBeenCalled();
  });

  test("shows a worker's question with its real text, options, and a custom answer box", async () => {
    const { container } = await renderList([question]);
    const text = container.textContent ?? "";
    expect(text).toContain("A subagent has a question");
    expect(text).toContain("asks a question");
    expect(text).toContain("Which auth provider should I wire up?");
    expect(text).toContain("Sign in with GitHub");
    expect(text).toContain("Magic link");
    expect(container.querySelector('input[aria-label="Custom answer"]')).not.toBeNull();
    expect(text).not.toContain("Answer in thread");
  });

  test("answers the worker's question in place when an option is picked and submitted", async () => {
    const { container, onRespond, onOpenWorker } = await renderList([question]);
    await click(buttonNamed(container, "2Magic link"));
    await click(buttonNamed(container, "Send answer"));
    expect(onRespond).toHaveBeenCalledTimes(1);
    expect(onRespond).toHaveBeenCalledWith(CHILD_THREAD, "question-1", {
      answers: { provider: "magic" },
    });
    expect(onOpenWorker).not.toHaveBeenCalled();
  });

  test("opens the worker thread only from the worker link", async () => {
    const { container, onRespond, onOpenWorker } = await renderList([permission]);
    await click(buttonNamed(container, "SIVI-3 · Fix the flaky tests"));
    expect(onOpenWorker).toHaveBeenCalledWith(CHILD_THREAD);
    expect(onRespond).not.toHaveBeenCalled();
  });

  test("leaves a worker's question alone when Escape is pressed outside it", async () => {
    const { container, onRespond } = await renderList([question]);
    const press = (target: EventTarget) =>
      act(async () => {
        target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
    await press(document.body);
    expect(onRespond).not.toHaveBeenCalled();
    const panel = container.querySelector<HTMLElement>("[data-question-panel]");
    if (panel === null) throw new Error("The worker question panel was not rendered");
    await press(panel);
    expect(onRespond).toHaveBeenCalledWith(CHILD_THREAD, "question-1", { dismissed: true });
  });
});

describe("crewApprovalsHeading", () => {
  const fromOtherWorker = (item: CrewApproval): CrewApproval => ({
    ...item,
    childThreadId: ThreadId.make("other-worker-thread"),
  });

  test("counts workers, not requests, when one worker asks twice", () => {
    expect(crewApprovalsHeading([question, question])).toBe("A subagent has a question");
    expect(crewApprovalsHeading([permission, question])).toBe("A subagent is waiting on you");
  });

  test("names approvals, questions, and a mix of both across workers", () => {
    expect(crewApprovalsHeading([permission, fromOtherWorker(permission)])).toBe(
      "2 subagents need your approval",
    );
    expect(crewApprovalsHeading([question, fromOtherWorker(question)])).toBe(
      "2 subagents have questions",
    );
    expect(crewApprovalsHeading([permission, fromOtherWorker(question)])).toBe(
      "2 subagents are waiting on you",
    );
  });
});
