import { expect, test } from "bun:test";
import { EnvironmentId } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { mergeFleetThreads } from "../../src/lib/useFleetThreads.ts";
import { makeThread } from "../support/workspaceFixtures.ts";

const environment = { id: EnvironmentId.make("env_b"), name: "B" };
const pointer = makeThread("pointer", { environment, remoteThreadId: ThreadId.make("remote_t1") });
const remote = makeThread("remote_t1", { title: "Latest title" });

test("the remote thread replaces its local pointer while identical IDs on other machines survive", () => {
  const local = makeThread("remote_t1");
  const third = { id: EnvironmentId.make("env_c"), name: "C" };
  const sources = [
    { environment, threads: [remote] },
    { environment: third, threads: [makeThread("remote_t1")] },
  ];
  const all = mergeFleetThreads([pointer, local], sources);
  expect(all).toHaveLength(3);
  expect(new Set(all.map((item) => item.key)).size).toBe(3);
  expect(all.find((item) => item.environment?.id === environment.id)?.thread).toBe(remote);
  expect(
    mergeFleetThreads([pointer, local], sources, environment.id).map((item) => item.thread),
  ).toEqual([remote]);
});

test("an offline machine retains the pointer under the eventual remote row key", () => {
  const [offline] = mergeFleetThreads([pointer], [], environment.id);
  const [online] = mergeFleetThreads([], [{ environment, threads: [remote] }]);
  expect(offline?.threadId).toBe(remote.id);
  expect(offline?.key).toBe(online?.key);
});

test("after moving back, a remote pointer resolves to the single local thread", () => {
  const self = { id: EnvironmentId.make("env_a"), name: "This machine" };
  const local = makeThread("returned");
  const moved = makeThread("t1", { environment: self, remoteThreadId: local.id });
  const sources = [{ environment, threads: [moved] }];

  expect(
    mergeFleetThreads([local], sources, undefined, self.id).map((item) => item.thread),
  ).toEqual([local]);
  expect(mergeFleetThreads([local], sources, environment.id, self.id)).toHaveLength(0);
});
