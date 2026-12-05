import { describe, expect, test } from "bun:test";
import type { ScheduledTask } from "@scuttle/contracts";
import { ProjectId, ScheduledTaskId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { ScheduleRow } from "../../../src/components/settings/ScheduleRow.tsx";

const task: ScheduledTask = {
  id: ScheduledTaskId.make("task-1"),
  projectId: ProjectId.make("proj-1"),
  name: "Nightly checks",
  prompt: "Run checks",
  cronExpression: "0 2 * * *",
  timezone: "UTC",
  enabled: true,
  exactTiming: false,
  runCount: 0,
  runtime: "local",
  createdAt: "2026-06-01T00:00:00.000Z",
  updatedAt: "2026-06-01T00:00:00.000Z",
};

const renderSwitch = (enabled: boolean) => {
  const html = renderToStaticMarkup(
    <ScheduleRow
      task={{ ...task, enabled }}
      projectName="scuttle"
      now={Date.parse("2026-06-01T12:00:00.000Z")}
      runs={undefined}
      expanded={false}
      busy={false}
      error={undefined}
      onToggleHistory={() => undefined}
      onToggleEnabled={() => undefined}
      onRunNow={() => undefined}
      onEdit={() => undefined}
      onDelete={() => undefined}
    />,
  );
  const control = html.match(/<[^>]*role="switch"[^>]*>/)?.[0];
  expect(control).toBeDefined();
  return control ?? "";
};

const attr = (tag: string, name: string) => tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1];

describe("Schedule row enable switch", () => {
  test("keeps the same accessible name whether the schedule is active or paused", () => {
    const active = renderSwitch(true);
    const paused = renderSwitch(false);
    expect(attr(active, "aria-label")).toBe("Enable Nightly checks");
    expect(attr(paused, "aria-label")).toBe("Enable Nightly checks");
    expect(attr(active, "aria-checked")).toBe("true");
    expect(attr(paused, "aria-checked")).toBe("false");
  });

  test("is in the plain Tab order with a focus ring", () => {
    const control = renderSwitch(true);
    expect(attr(control, "tabindex")).toBe("0");
    expect(control).toContain("focus-visible:shadow-focus");
  });
});
