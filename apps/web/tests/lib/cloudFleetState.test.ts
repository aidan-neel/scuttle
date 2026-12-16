import { expect, test } from "bun:test";
import { EnvironmentId } from "@scuttle/contracts";
import * as merge from "../../src/lib/useFleetThreads.ts";
import { cloudAgent, cloudThread } from "../support/cloudFleetFixtures.ts";
import { makeAgent, makeThread, TEST_TIME } from "../support/workspaceFixtures.ts";

const environment = { id: EnvironmentId.make("env_online"), name: "Laptop" };
const localAgent = makeAgent("local", "local-primary");
const remoteAgent = makeAgent("remote", "remote-primary");
const localThread = makeThread("local");
const remoteThread = makeThread("remote");
const remote = [{ environment, agents: [remoteAgent], threads: [remoteThread] }];

test("live agents win by id and the offline profile remains available in its environment", () => {
  const cloud = [
    cloudAgent,
    { ...cloudAgent, id: localAgent.id },
    { ...cloudAgent, id: remoteAgent.id },
    { ...cloudAgent, id: "gone", deletedAt: TEST_TIME },
  ];
  const rows = (selected?: string | null) =>
    merge.mergeFleetAgents([localAgent], remote, selected, "self", cloud).map((row) => row.agent);

  expect(rows()).toEqual([localAgent, remoteAgent, cloudAgent]);
  expect(rows(null)).toEqual([localAgent]);
  expect(rows(environment.id)).toEqual([remoteAgent]);
  expect(rows("env_sleep")).toEqual([cloudAgent]);
});

test("live threads win by id and the offline list excludes deleted and agent threads", () => {
  const cloud = [
    cloudThread,
    { ...cloudThread, id: localThread.id },
    { ...cloudThread, id: remoteThread.id },
    { ...cloudThread, id: "gone", deletedAt: TEST_TIME },
    { ...cloudThread, id: "primary", agentId: cloudAgent.id },
  ];
  const rows = (selected?: string | null) =>
    merge
      .mergeFleetThreads([localThread], remote, selected, "self", cloud)
      .map((row) => row.thread);

  expect(rows()).toEqual([localThread, remoteThread, cloudThread]);
  expect(rows(null)).toEqual([localThread]);
  expect(rows(environment.id)).toEqual([remoteThread]);
  expect(rows("env_sleep")).toEqual([cloudThread]);
});

test("an offline pointer opens the synced conversation until the live record returns", () => {
  const host = { id: EnvironmentId.make("env_sleep"), name: "Studio Mac" };
  const thread = makeThread(cloudThread.id);
  const pointer = makeThread("pointer", { environment: host, remoteThreadId: thread.id });
  const rows = (threads: (typeof thread)[]) =>
    merge.mergeFleetThreads([pointer], [{ environment: host, threads }], host.id, "self", [
      cloudThread,
    ]);

  expect(rows([]).map((row) => row.thread)).toEqual([cloudThread]);
  expect(rows([thread]).map((row) => row.thread)).toEqual([thread]);
});
