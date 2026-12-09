import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { PrWatch, type PrSnapshot } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { act } from "react";
import type { Root } from "react-dom/client";
import { makeEntry, makeProject } from "../../support/pullRequestFixtures.ts";

type ActivityModule = typeof import("../../../src/components/pulls/usePrActivity.ts");
type ListModule = typeof import("../../../src/components/pulls/usePullRequests.ts");

const EVENTS = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const GIT_API = Bun.resolveSync("../../../src/components/git/gitApi.ts", import.meta.dir);

const snapshot = (number: number): PrSnapshot => ({
  forge: "github",
  repo: "acme/electrobun",
  number,
  title: "Cache node modules",
  url: `https://github.com/acme/electrobun/pull/${number}`,
  state: "open",
  isDraft: false,
  headSha: "abc123",
  headBranch: "cache-node",
  baseBranch: "main",
  mergeable: "mergeable",
  passedChecks: 1,
  failedChecks: 0,
  pendingChecks: 0,
  checks: [],
  comments: [],
  updatedAt: "2026-12-08T10:00:00.000Z",
});

const reads: number[] = [];
let readGate: Promise<void> | null = null;
let watches: ReadonlyArray<PrWatch> = [];
let gitFailure: Error | null = null;

const fakeApi = {
  readPr: async ({ number }: { readonly number: number }) => {
    reads.push(number);
    if (readGate !== null) await readGate;

    return snapshot(number);
  },
  listPrWatches: async () => watches,
};

let originals: { events: object; git: object };
let activity: ActivityModule;
let list: ListModule;
let reactDom: typeof import("react-dom/client");
let root: Root | null = null;

beforeAll(async () => {
  originals = { events: { ...(await import(EVENTS)) }, git: { ...(await import(GIT_API)) } };
  await mock.module(EVENTS, () => ({ ...originals.events, getPlatformApi: async () => fakeApi }));
  await mock.module(GIT_API, () => ({
    ...originals.git,
    getGitApi: async () => {
      if (gitFailure !== null) throw gitFailure;

      return { listPullRequests: async () => ({ items: [] }), getGitStatus: async () => null };
    },
  }));
  GlobalRegistrator.register({ url: "http://localhost:5173/" });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  reactDom = await import("react-dom/client");
  activity = await import("../../../src/components/pulls/usePrActivity.ts");
  list = await import("../../../src/components/pulls/usePullRequests.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  reads.length = 0;
  readGate = null;
  gitFailure = null;
});

afterAll(async () => {
  await mock.module(EVENTS, () => originals.events);
  await mock.module(GIT_API, () => originals.git);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = (ms = 20) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

const mountNode = async (node: React.ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = reactDom.createRoot(host);
  await act(async () => root?.render(node));
  await settle();

  return host;
};

function ActivityProbe({ number }: { readonly number: number }) {
  const { state } = activity.usePrActivity(makeEntry(number));

  return <p>{state.kind}</p>;
}

describe("pull request activity cache", () => {
  test("fetches a row's checks once when it is hovered before it is opened", async () => {
    activity.warmPrActivity(makeEntry(101));
    activity.warmPrActivity(makeEntry(101));
    await settle();
    activity.warmPrActivity(makeEntry(101));
    await settle();

    expect(reads).toEqual([101]);
  });

  test("opens a warmed pull request ready at once and revalidates behind it", async () => {
    activity.warmPrActivity(makeEntry(102));
    await settle();
    reads.length = 0;
    readGate = new Promise(() => undefined);

    const host = await mountNode(<ActivityProbe number={102} />);

    expect(host.textContent).toBe("ready");
    expect(reads).toEqual([102]);
  });

  test("shows loading for a pull request nobody has read", async () => {
    readGate = new Promise(() => undefined);

    const host = await mountNode(<ActivityProbe number={103} />);

    expect(host.textContent).toBe("loading");
  });
});

function ListProbe() {
  const { state, refreshing } = list.usePullRequestList([makeProject("p1", "app")]);

  return (
    <p>{`${state.kind}:${refreshing ? "refreshing" : "idle"}:${state.kind === "ready" ? state.failures.length : 0}`}</p>
  );
}

describe("usePullRequestList", () => {
  test("stops refreshing and reports the failure when the git api cannot be reached", async () => {
    gitFailure = new Error("server unreachable");

    const host = await mountNode(<ListProbe />);

    expect(host.textContent).toBe("ready:idle:1");
  });
});

function WatchProbe() {
  return (
    <p>
      {list
        .usePrWatches()
        .map((watch) => watch.title)
        .join(",")}
    </p>
  );
}

describe("usePrWatches", () => {
  const watch = (title: string) =>
    Schema.decodeUnknownSync(PrWatch)({
      id: `w-${title}`,
      threadId: "t1",
      projectId: "p1",
      forge: "github",
      repo: "acme/electrobun",
      number: 640,
      url: "https://github.com/acme/electrobun/pull/640",
      title,
      until: "checks",
      status: "watching",
      createdAt: "2026-12-08T10:00:00.000Z",
      updatedAt: "2026-12-08T10:00:00.000Z",
    });

  test("paints the watches it last saw before the new list arrives", async () => {
    watches = [watch("first")];
    await mountNode(<WatchProbe />);
    await act(async () => root?.unmount());
    root = null;
    watches = [watch("second")];
    fakeApi.listPrWatches = () => new Promise<ReadonlyArray<PrWatch>>(() => undefined);

    const host = await mountNode(<WatchProbe />);

    expect(host.textContent).toBe("first");
    fakeApi.listPrWatches = async () => watches;
  });
});
