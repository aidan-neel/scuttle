import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { LiveOutput } from "@scuttle/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import { OutputPeek } from "../../../../src/components/thread/crew/CrewWorkerRow.tsx";

type ClientModule = typeof import("react-dom/client");

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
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

const output = (tail: ReadonlyArray<string>): LiveOutput => ({
  lines: tail.length,
  tail,
  lastOutputAt: new Date().toISOString(),
});

const lineNodes = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLParagraphElement>('[role="log"] p.whitespace-pre'),
];

describe("OutputPeek", () => {
  test("updates its tail lines in place when new output scrolls the tail", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
    await act(async () =>
      root?.render(<OutputPeek output={output(["beat-1", "beat-2", "beat-3"])} />),
    );
    const before = lineNodes(container);

    await act(async () =>
      root?.render(<OutputPeek output={output(["beat-2", "beat-3", "beat-4"])} />),
    );
    const after = lineNodes(container);

    expect(after.map((line) => line.textContent)).toEqual(["beat-2", "beat-3", "beat-4"]);
    expect(after.filter((line, index) => line === before[index])).toHaveLength(before.length);
  });
});
