import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { CrewApproval, PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { AgentDelegationId, ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as motion from "motion/react";
import { act, type ReactNode, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import type { Crew, CrewMember } from "../../../src/components/thread/crew/useCrew.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type RouterModule = typeof import("@tanstack/react-router");
type TailModule = typeof import("../../../src/components/agents/BotLiveTail.tsx");
type CardModule = typeof import("../../../src/components/thread/ApprovalCard.tsx");
type CrewModule = typeof import("../../../src/components/thread/crew/useCrew.ts");

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

const COMPOSER_ID = "composer-lead";
const AT = "2026-12-04T00:00:00.000Z";

const SUBAGENT_LINK = Bun.resolveSync(
  "../../../src/components/thread/SubagentInlineLink.tsx",
  import.meta.dir,
);

let isoLayoutEffect: Record<string, unknown>;
let originalLink: Record<string, unknown>;
let client: ClientModule;
let routerModule: RouterModule;
let liveTail: TailModule;
let cardModule: CardModule;
let crewModule: CrewModule;
let root: Root | null = null;

beforeAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = true;
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  originalLink = { ...(await import(SUBAGENT_LINK)) };
  await mock.module(SUBAGENT_LINK, () => ({
    ...originalLink,
    SubagentInlineLink: ({ label }: { readonly label: ReactNode }) => <>{label}</>,
  }));
  GlobalRegistrator.register({ settings: { device: { prefersReducedMotion: "reduce" } } });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  routerModule = await import("@tanstack/react-router");
  liveTail = await import("../../../src/components/agents/BotLiveTail.tsx");
  cardModule = await import("../../../src/components/thread/ApprovalCard.tsx");
  crewModule = await import("../../../src/components/thread/crew/useCrew.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  await mock.module(SUBAGENT_LINK, () => originalLink);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const permission = (id: string, threadId: string): PendingApproval => ({
  id: ApprovalId.make(id),
  threadId: ThreadId.make(threadId),
  turnId: TurnId.make(`${threadId}-turn`),
  kind: "permission",
  title: "Approve shell command",
  options: [
    { id: "allow", label: "Allow" },
    { id: "decline", label: "Deny" },
  ],
  status: "pending",
  createdAt: AT,
});

const crewAsk = (id: string, worker: string): CrewApproval => ({
  approval: permission(id, worker),
  delegationId: AgentDelegationId.make(`delegation-${worker}`),
  childThreadId: ThreadId.make(worker),
  key: worker,
  title: `Brief for ${worker}`,
});

const asking = (ask: CrewApproval): CrewMember => ({
  starting: false,
  delegationId: ask.delegationId,
  childThreadId: ask.childThreadId,
  name: ask.key ?? ask.childThreadId,
  status: "running",
  createdAt: AT,
  look: { kind: "bot", avatar: deriveBotAvatar(ask.childThreadId) },
  model: "Claude Opus 5.5",
  isBot: false,
  brief: ask.title,
  approval: ask,
  ask: { title: ask.approval.title, createdAt: AT },
});

const withoutAsk = (member: CrewMember, approvalId: string): CrewMember =>
  member.approval?.approval.id === approvalId
    ? { ...member, approval: undefined, ask: undefined }
    : member;

interface Deferred {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}

const deferred = (): Deferred => {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });

  return { promise, resolve };
};

interface Setup {
  readonly workers: ReadonlyArray<CrewApproval>;
  readonly others?: ReadonlyArray<CrewApproval>;
  readonly lead?: PendingApproval;
}

const harness: { clear: (approvalId: string) => void } = { clear: () => {} };

// Mirrors the thread page: the lead's cards in the turn list, then the live crew tail.
function Thread({ setup, answer }: { readonly setup: Setup; readonly answer: Deferred }) {
  const { ApprovalCard } = cardModule;
  const { BotLiveTail } = liveTail;
  const { sortCrew } = crewModule;
  const [members, setMembers] = useState<ReadonlyArray<CrewMember>>(() =>
    setup.workers.map(asking),
  );
  const [others, setOthers] = useState(setup.others ?? []);
  const clear = (approvalId: string) => {
    setMembers((prev) => sortCrew(prev.map((member) => withoutAsk(member, approvalId))));
    setOthers((prev) => prev.filter((item) => item.approval.id !== approvalId));
  };
  harness.clear = clear;
  const send = (approvalId: string, _input: RespondApprovalInput) =>
    answer.promise.then(() => clear(approvalId));
  const crew: Crew = {
    scope: "live",
    members,
    otherAsks: others,
    respond: (_member, approvalId, input) => send(approvalId, input),
    respondOther: (_childThreadId, approvalId, input) => send(approvalId, input),
  };

  return (
    <>
      <div data-approval-scope={COMPOSER_ID}>
        {setup.lead !== undefined && (
          <ApprovalCard
            approval={setup.lead}
            returnFocusId={COMPOSER_ID}
            onRespond={async () => undefined}
          />
        )}
      </div>
      <form>
        <BotLiveTail
          crewRow={null}
          crewRowLive={false}
          handingOver={false}
          crew={crew}
          returnFocusId={COMPOSER_ID}
          onOpenWorker={() => {}}
        />
        <textarea id={COMPOSER_ID} aria-label="Message" />
      </form>
      <input aria-label="Elsewhere" />
    </>
  );
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

async function renderThread(setup: Setup) {
  const { createMemoryHistory, createRootRoute, createRouter, RouterProvider } = routerModule;
  const answer = deferred();
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <Thread setup={setup} answer={answer} /> }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  await router.load();
  await act(async () => {
    root = client.createRoot(host);
    root.render(<RouterProvider router={router} />);
  });
  await settle();

  return answer;
}

const NESTED_ASKS = '[aria-label="Subagents waiting on you"]';

// Stands in for Shift+Tab onto a button, then Enter: happy-dom does not turn Enter into a click.
const pressButton = (selector: string, label: string) =>
  act(async () => {
    const ask = document.querySelector<HTMLElement>(selector);
    if (ask === null) throw new Error(`The live tail does not show ${selector}.`);
    const button = [...ask.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === label,
    );
    if (button === undefined) throw new Error(`${selector} has no ${label} button.`);
    button.focus();
    button.click();
  });

const workerAsk = (approvalId: string) => `[data-crew-ask="${approvalId}"]`;

const answerArrives = async (answer: Deferred) => {
  await act(async () => {
    answer.resolve();
    await answer.promise;
  });
  await settle();
};

const focusedAsk = () => {
  const active = document.activeElement;
  if (active === null || !active.hasAttribute("data-permission-card")) return null;
  return active.closest("[data-crew-ask]")?.getAttribute("data-crew-ask") ?? null;
};

const composer = () => document.getElementById(COMPOSER_ID);

describe("live crew tail approval focus return", () => {
  test("allowing one of two worker asks moves focus to the ask still waiting", async () => {
    const answer = await renderThread({
      workers: [crewAsk("first", "scut-1"), crewAsk("second", "scut-2")],
    });

    await pressButton(workerAsk("first"), "Allow");
    await answerArrives(answer);

    expect(document.querySelector('[data-crew-ask="first"]')).toBeNull();
    expect(focusedAsk()).toBe("second");
  });

  test("allowing the only worker ask returns focus to the composer", async () => {
    const answer = await renderThread({ workers: [crewAsk("only", "scut-1")] });

    await pressButton(workerAsk("only"), "Allow");
    await answerArrives(answer);

    expect(document.querySelector("[data-crew-ask]")).toBeNull();
    expect(document.activeElement).toBe(composer());
  });

  test("Deny cleared by sync before the answer returns still reaches the composer", async () => {
    const answer = await renderThread({ workers: [crewAsk("only", "scut-1")] });

    await pressButton(workerAsk("only"), "Deny");
    await act(async () => harness.clear("only"));
    await answerArrives(answer);

    expect(document.activeElement).toBe(composer());
  });

  test("answering the last worker ask moves focus to the lead's card still waiting", async () => {
    const lead = permission("lead-write", "lead");
    const answer = await renderThread({ workers: [crewAsk("only", "scut-1")], lead });

    await pressButton(workerAsk("only"), "Allow");
    await answerArrives(answer);

    expect(document.activeElement).toBe(document.querySelector('[data-approval-id="lead-write"]'));
  });

  test("answering the lead's card moves focus to a worker ask still waiting in the live tail", async () => {
    const lead = permission("lead-write", "lead");
    await renderThread({ workers: [crewAsk("only", "scut-1")], lead });

    await pressButton('[data-approval-id="lead-write"]', "Allow");
    await settle();

    expect(focusedAsk()).toBe("only");
  });

  test("allowing a nested worker's ask moves focus to the worker ask still waiting", async () => {
    const answer = await renderThread({
      workers: [crewAsk("direct", "scut-1")],
      others: [crewAsk("nested", "scut-9")],
    });

    await pressButton(NESTED_ASKS, "Allow");
    await answerArrives(answer);

    expect(focusedAsk()).toBe("direct");
  });

  test("focus the reader moved elsewhere while the answer was sent stays there", async () => {
    const answer = await renderThread({
      workers: [crewAsk("first", "scut-1"), crewAsk("second", "scut-2")],
    });
    const elsewhere = document.querySelector<HTMLElement>('[aria-label="Elsewhere"]');
    if (elsewhere === null) throw new Error("The outside input did not render.");

    await pressButton(workerAsk("first"), "Allow");
    await act(async () => elsewhere.focus());
    await answerArrives(answer);

    expect(document.activeElement).toBe(elsewhere);
  });
});
