import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { CdpClient } from "../../apps/server/src/services/browser/cdpClient.ts";
import { asArray, asRecord, isRecord } from "../e2e/json.ts";
import { commandOf } from "./memoryProbe.ts";

const MB = 1024 * 1024;

const browserSocket = (browserPid: number): string => {
  const dir = /--user-data-dir=(\S+)/.exec(commandOf(browserPid))?.[1];
  if (dir === undefined) throw new Error("Chromium has no profile folder.");
  const [port, path] = NodeFS.readFileSync(NodePath.join(dir, "DevToolsActivePort"), "utf8").split(
    "\n",
  );
  return `ws://127.0.0.1:${port}${path}`;
};

/** What the renderer's memory is made of, from Chromium's own memory-infra dump. */
export const rendererBreakdown = async (browserPid: number): Promise<ReadonlyArray<string>> => {
  const cdp = await CdpClient.connect(browserSocket(browserPid));
  const events: unknown[] = [];
  cdp.on("Tracing.dataCollected", (params) => {
    events.push(...asArray(params["value"], "trace events"));
  });
  const done = new Promise<void>((resolve) => {
    cdp.on("Tracing.tracingComplete", () => resolve());
  });
  await cdp.send("Tracing.start", {
    traceConfig: {
      includedCategories: ["disabled-by-default-memory-infra"],
      excludedCategories: ["*"],
      memoryDumpConfig: { triggers: [] },
    },
  });
  await cdp.send("Tracing.requestMemoryDump", { levelOfDetail: "detailed" }, 60_000);
  await cdp.send("Tracing.end");
  await done;
  cdp.close();
  const renderers = new Set(
    events.flatMap((raw) => {
      const event = asRecord(raw, "event");
      const args = isRecord(event["args"]) ? event["args"] : {};
      return event["name"] === "process_name" && args["name"] === "Renderer" ? [event["pid"]] : [];
    }),
  );
  const totals = new Map<string, number>();
  for (const raw of events) {
    const event = asRecord(raw, "event");
    if (event["ph"] !== "v" || !renderers.has(event["pid"])) continue;
    const dumps = asRecord(asRecord(event["args"], "args")["dumps"], "dumps");
    if (!isRecord(dumps["allocators"])) continue;
    for (const [name, dump] of Object.entries(dumps["allocators"])) {
      const attrs = asRecord(asRecord(dump, name)["attrs"] ?? {}, "attrs");
      const size = attrs["size"];
      if (!isRecord(size) || name.startsWith("global/")) continue;
      totals.set(name, (totals.get(name) ?? 0) + Number.parseInt(String(size["value"]), 16) / MB);
    }
  }
  return [...totals]
    .filter(([, size]) => size >= 0.75)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 60)
    .map(([name, size]) => `${size.toFixed(1).padStart(7)}  ${name}`);
};
