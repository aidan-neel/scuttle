/**
 * Memory of the built app and its server on a workspace with long threads.
 * Linux only: it reads /proc. Run `bun --filter @scuttle/web build` first, then
 * `bun scripts/bench/memory.ts [--scene home|threads|scroll|images|stream] [--breakdown "back home"] [--out report.json] [--heap file.heapsnapshot]`.
 */
import * as NodeFS from "node:fs";
import { CdpBrowserEngine } from "../../apps/server/src/services/browser/CdpBrowserEngine.ts";
import { AUTH_GATE_KEY } from "../e2e/authGateSeed.ts";
import { setSessionCookie } from "../e2e/cdpDriver.ts";
import { startHarness } from "../e2e/harness.ts";
import { rendererBreakdown } from "./memoryBreakdown.ts";
import { childrenOf, commandOf, type MemorySample, pageMb, sampleMemory } from "./memoryProbe.ts";
import { SCENES } from "./memoryScenes.ts";

const option = (name: string): string | undefined => {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
};
const sceneName = option("--scene") ?? "threads";
const breakdownStep = option("--breakdown");
const scene = SCENES[sceneName];
if (scene === undefined) throw new Error(`Scenes: ${Object.keys(SCENES).join(", ")}`);

const h = await startHarness({
  web: "dist",
  home: "isolated",
  startupProbes: false,
  keepTemp: false,
  log: () => {},
});
const engine = new CdpBrowserEngine();
const samples: MemorySample[] = [];
try {
  const serverPid = childrenOf(process.pid).find((pid) => commandOf(pid).includes("server"));
  if (serverPid === undefined) throw new Error("The server process was not found.");
  const handle = await engine.newPage({ width: 1440, height: 900, colorScheme: "dark" });
  await setSessionCookie(handle.cdp, h);
  // Attached DevTools domains keep response bodies and node maps of their own.
  await handle.cdp.send("Network.disable");
  await handle.cdp.send("DOM.disable");
  // Clean-up timers of half a minute or more fire ten times sooner, so a run stays under a minute.
  await handle.cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `{ const later = window.setTimeout; window.setTimeout = (run, ms, ...rest) => later(run, ms >= 30_000 ? ms / 10 : ms, ...rest); }
      localStorage.setItem(${JSON.stringify(AUTH_GATE_KEY)}, "guest")`,
  });
  let peakMb = 0;
  const watchPeak = () => {
    peakMb = Math.max(peakMb, pageMb(engine.browserPid ?? 0));
  };
  const sample = async (step: string) => {
    watchPeak();
    const taken = await sampleMemory(step, handle, engine.browserPid ?? 0, serverPid, peakMb);
    peakMb = 0;
    samples.push(taken);
    if (step === breakdownStep)
      console.log((await rendererBreakdown(engine.browserPid ?? 0)).join("\n"));
    console.log(
      `${step.padEnd(26)} heap ${taken.heapMb}  renderer ${taken.rendererMb}  gpu ${taken.gpuMb}  peak ${taken.peakMb}  server ${taken.serverMb}  nodes ${taken.nodes}  listeners ${taken.listeners}`,
    );
  };
  await scene({ h, handle, sample, watchPeak, passes: Number(option("--passes") ?? 3) });
  const text = await handle.evaluate<string>("document.body.innerText.slice(0, 200)");
  if (!text) throw new Error("The page is blank.");

  const heapPath = option("--heap");
  if (heapPath !== undefined) {
    const writer = Bun.file(heapPath).writer();
    handle.cdp.on("HeapProfiler.addHeapSnapshotChunk", (params) => {
      writer.write(String(params["chunk"]));
    });
    await handle.cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false }, 120_000);
    await writer.end();
  }
  const out = option("--out");
  if (out !== undefined) NodeFS.writeFileSync(out, `${JSON.stringify(samples, null, 2)}\n`);
} finally {
  await engine.dispose();
  await h.stop();
}
process.exit(0);
