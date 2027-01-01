import { expect, test } from "bun:test";
import {
  parseCaptainSlashCommand as parse,
  formatSwarmProposalBullets,
} from "../../../src/services/captain/captainSlashCommands.ts";

test("matches only complete leading commands and preserves prompt whitespace", () => {
  for (const text of ["", "hello", "see /goal", "/sidebar", "/fork-other", "/unknown"]) {
    expect(parse(text)).toBeNull();
  }
  expect(parse(" /side  check\nthis ")).toEqual({ kind: "side", prompt: "check\nthis" });
  expect(parse("/fork")).toEqual({ kind: "fork", mode: "full", prompt: "" });
  expect(parse("/fork-summary prompt")).toEqual({
    kind: "fork",
    mode: "summary",
    prompt: "prompt",
  });
});

test("recognizes outcomes and metric targets", () => {
  const title = "Ship dark mode settings";
  expect(parse("/goal " + title)).toEqual({ kind: "goal", rawArgs: title, title });
  const rawArgs = "p95-latency < 120ms Reduce API p95 latency";
  expect(parse("/goal " + rawArgs)).toEqual({
    kind: "goal",
    rawArgs,
    key: "p95-latency",
    direction: "lower",
    target: 120,
    unit: "ms",
    title: "Reduce API p95 latency",
  });
  expect(parse("/goal coverage>=98.5%")).toMatchObject({
    title: "coverage",
    direction: "higher",
    target: 98.5,
    unit: "%",
  });
  expect(parse("/goal score > 0")).toMatchObject({ key: "score", target: 0 });
});

test("parses leading swarm flags in either order", () => {
  expect(parse("/swarm sweep --workers 4 --budget 15 Migrate all routes to Effect 4")).toEqual({
    kind: "swarm",
    pattern: "sweep",
    workers: 4,
    maxBudgetUsd: 15,
    brief: "Migrate all routes to Effect 4",
  });
  expect(parse("/swarm build --budget=2.5 --workers 1 Keep --workers 2")).toMatchObject({
    workers: 1,
    maxBudgetUsd: 2.5,
    brief: "Keep --workers 2",
  });
  expect(parse("/swarm hillclimb Optimize bundle size")).toEqual({
    kind: "swarm",
    pattern: "hillclimb",
    brief: "Optimize bundle size",
  });
  for (const flag of [
    "--workers 0",
    "--workers 1.5",
    "--budget -1",
    "--budget",
    "--budget 1 --budget 2",
    "--unknown",
  ]) {
    expect(parse("/swarm sweep " + flag)).toBeNull();
  }
  expect(parse("/swarm unsupported")).toBeNull();
});

test("shows uncapped plans explicitly", () => {
  expect(
    formatSwarmProposalBullets({
      pattern: "build",
      title: "Build",
      brief: "Build",
      plannedWorkers: 1,
      maxBudgetUsd: null,
      maxTurnsPerWorker: null,
      models: [],
    }),
  ).toEqual(["build · 1 worker", "Default model", "No budget cap · No turn cap"]);
});
