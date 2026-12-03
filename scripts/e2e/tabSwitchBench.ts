import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { Driver, type Page } from "./cdpDriver.ts";
import {
  createThread,
  type Fixture,
  getThreadDetail,
  setupFixture,
  threadOf,
  turnsOf,
  waitForIdle,
} from "./fixtures.ts";
import { type Harness, startHarness, type WebMode } from "./harness.ts";
import { asRecord, getString, type JsonRecord } from "./json.ts";
import { COMPOSER, js, TAB } from "./scenarioKit.ts";

interface Workload {
  readonly name: string;
  readonly turns: number;
  readonly rich: boolean;
}

const WORKLOADS: ReadonlyArray<Workload> = [
  { name: "light", turns: 1, rich: false },
  { name: "medium", turns: 6, rich: true },
  { name: "heavy", turns: 30, rich: true },
];

type RenderPath = "software" | "gpu";
const RENDER_PATHS: ReadonlyArray<RenderPath> = ["gpu", "software"];

/**
 * Headless Chromium rasterizes in software, so the app turns its transitions off. This stub
 * answers the app's WebGL probe the way a GPU machine does, so the "gpu" rows run the code path
 * desktop users get. Rasterization itself stays in software.
 */
const GPU_PROBE_STUB = `(() => {
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    if (type !== "webgl") return real.call(this, type, ...rest);
    return {
      getExtension: (name) =>
        name === "WEBGL_debug_renderer_info"
          ? { UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }
          : name === "WEBGL_lose_context"
            ? { loseContext() {} }
            : null,
      getParameter: (param) => (param === 1 ? "Apple M-series" : "Apple"),
    };
  };
})()`;

const richReply = (seed: string, index: number): string => {
  const code = Array.from(
    { length: 36 },
    (_, line) =>
      `  const ${seed}Step${index}_${line} = await queue.take({ lane: ${line}, retries: ${index} });`,
  ).join("\n");
  const bullets = Array.from(
    { length: 5 },
    (_, item) =>
      `- Lane ${item} of step ${index} keeps \`${seed}.lane${item}\` **ordered** and retries through [the queue](https://example.com/${seed}/${index}/${item})`,
  ).join("\n");
  return [
    `## Step ${index}: rebalance the ${seed} scheduler`,
    `The scheduler for \`${seed}\` drained lane ${index} before the others, so later work waited behind a full queue. This step moves the take loop behind one budget and keeps the order stable.`,
    bullets,
    `\`\`\`ts\nexport async function ${seed}Drain${index}(queue: Queue) {\n${code}\n  return queue.size;\n}\n\`\`\``,
    `| Lane | Before | After |\n| --- | --- | --- |\n| ${index}.0 | 41 ms | 12 ms |\n| ${index}.1 | 77 ms | 19 ms |\n| ${index}.2 | 130 ms | 33 ms |`,
    `\`\`\`bash\nbun test --filter ${seed} --rerun-each ${index + 1}\ngit diff --stat origin/main\n\`\`\``,
    `Run ${index} left the queue empty and every lane within budget.`,
  ].join("\n\n");
};

interface SeededThread {
  readonly id: string;
  readonly title: string;
  readonly lastTurnId: string;
}

const seedThread = async (
  h: Harness,
  fx: Fixture,
  workload: Workload,
  side: string,
): Promise<SeededThread> => {
  const seed = `${workload.name}${side}`;
  const prompt = (index: number) => {
    const base = `Bench ${workload.name} ${side} turn ${index}`;
    if (!workload.rich) return base;
    const file = NodePath.join(h.tempRoot, `bench-${seed}-${index}.md`);
    NodeFS.writeFileSync(file, richReply(seed, index));
    return `${base} [tool] [paste:${file}]`;
  };
  const id = await createThread(h, fx, prompt(0));
  await waitForIdle(h, id);
  for (let index = 1; index < workload.turns; index += 1) {
    await h.apiOk("POST", `/api/threads/${id}/turns`, { prompt: prompt(index) });
    await waitForIdle(h, id);
  }
  const detail = await getThreadDetail(h, id);
  const last = turnsOf(detail).at(-1);
  if (last === undefined) throw new Error(`Thread ${id} has no turns`);
  return {
    id,
    title: getString(threadOf(detail), "title", "thread"),
    lastTurnId: getString(last, "id", "turn"),
  };
};

const WATCH_MS = 700;

/**
 * Times one switch inside the page, from the click event to the frames that show the target.
 * `content` is the first painted frame holding the target's last turn and composer. `settled` is
 * the first painted frame where both are fully opaque and the conversation sits at its end.
 * `longest` is the longest main-thread task from the click until WATCH_MS later, so work the app
 * defers past the first paint still counts.
 */
const probe = (target: SeededThread) => `(() => {
  delete window.__tabBench;
  const state = { t0: -1, content: -1, settled: -1, frames: 0, turns: 0, fetched: -1, longest: 0, timedOut: false, last: "no click seen" };
  const tasks = [];
  const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries()));
  observer.observe({ type: "longtask" });
  const publish = () => {
    tasks.push(...observer.takeRecords());
    observer.disconnect();
    const after = tasks.filter((task) => task.startTime + task.duration > state.t0);
    state.longest = Math.max(0, ...after.map((task) => task.duration));
    window.__tabBench = state;
  };
  const afterPaint = (fn) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => fn(performance.now());
    channel.port2.postMessage(0);
  };
  const opacityOf = (el) => {
    let opacity = 1;
    for (let node = el; node instanceof Element; node = node.parentElement)
      opacity *= Number(getComputedStyle(node).opacity);
    return opacity;
  };
  const tick = () => {
    state.frames += 1;
    const turn = document.querySelector('[data-turn-id=${js(target.lastTurnId)}]');
    const composer = document.getElementById(${js(`composer-${target.id}`)});
    const present = turn !== null && composer !== null;
    const scroller = present ? turn.closest(".overflow-y-auto") : null;
    const gap = scroller === null ? -1 : scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    const settled =
      scroller !== null && gap < 4 && opacityOf(turn) > 0.99 && opacityOf(composer) > 0.99;
    state.last = present
      ? "gap " + gap + ", turn opacity " + opacityOf(turn) + ", composer opacity " + opacityOf(composer)
      : "turn " + (turn !== null) + ", composer " + (composer !== null) + ", path " + location.pathname;
    afterPaint((now) => {
      if (present && state.content < 0) state.content = now - state.t0;
      if (!settled || state.settled >= 0) return;
      state.settled = now - state.t0;
      state.turns = document.querySelectorAll("[data-turn-id]").length;
      const fetched = performance
        .getEntriesByType("resource")
        .filter((entry) => entry.name.endsWith(${js(`/api/threads/${target.id}`)}) && entry.responseEnd > state.t0)
        .at(-1);
      if (fetched !== undefined) state.fetched = fetched.responseEnd - state.t0;
      clearTimeout(timeout);
      setTimeout(publish, Math.max(0, state.t0 + ${WATCH_MS} - now));
    });
    if (!settled) requestAnimationFrame(tick);
  };
  addEventListener(
    "click",
    (event) => {
      state.t0 = event.timeStamp;
      requestAnimationFrame(tick);
    },
    { capture: true, once: true },
  );
  const timeout = setTimeout(() => {
    window.__tabBench = { ...state, timedOut: true };
  }, 5000);
})()`;

interface Sample {
  readonly content: number;
  readonly settled: number;
  readonly frames: number;
  readonly turns: number;
  readonly fetched: number;
  readonly longest: number;
  readonly scriptMs: number;
  readonly layoutMs: number;
  readonly timedOut: boolean;
}

const num = (record: JsonRecord, key: string): number => {
  const value = record[key];
  return typeof value === "number" ? value : Number.NaN;
};

const switchTo = async (page: Page, target: SeededThread): Promise<Sample> => {
  const tab = await page.pick(TAB, { text: target.title });
  if (tab === null) throw new Error(`No tab for "${target.title}"`);
  const before = await page.cpuSeconds();
  await page.eval(probe(target));
  await page.click(tab);
  const state = asRecord(await page.waitFor("window.__tabBench", 8_000, 20), "tabBench");
  if (state.timedOut === true) {
    console.error(`  timed out switching to "${target.title}": ${String(state.last)}`);
  }
  await Bun.sleep(100);
  const after = await page.cpuSeconds();
  const spentMs = (...kinds: ReadonlyArray<string>) =>
    kinds.reduce((sum, kind) => sum + ((after.get(kind) ?? 0) - (before.get(kind) ?? 0)) * 1000, 0);
  return {
    content: num(state, "content"),
    settled: num(state, "settled"),
    frames: num(state, "frames"),
    turns: num(state, "turns"),
    fetched: num(state, "fetched"),
    longest: num(state, "longest"),
    scriptMs: spentMs("ScriptDuration"),
    layoutMs: spentMs("LayoutDuration", "RecalcStyleDuration"),
    timedOut: state.timedOut === true,
  };
};

const openAsTab = async (page: Page, webUrl: string, thread: SeededThread) => {
  await page.goto(`${webUrl}/threads/${thread.id}`);
  await page.waitForSelector(COMPOSER, 30_000);
  await page.waitForSelector(`[data-turn-id=${js(thread.lastTurnId)}]`, 30_000);
  await Bun.sleep(400);
};

const quantile = (values: ReadonlyArray<number>, q: number): number => {
  const sorted = values.toSorted((a, b) => a - b);
  const at = sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return at ?? Number.NaN;
};

interface Row {
  readonly workload: string;
  readonly render: RenderPath;
  readonly samples: number;
  readonly contentMs: number;
  readonly settledMs: number;
  readonly settledP90Ms: number;
  readonly settledMinMs: number;
  readonly settledMaxMs: number;
  readonly turnsShown: number;
  readonly longestTaskMs: number;
  readonly scriptMs: number;
  readonly layoutMs: number;
  readonly fetches: number;
  readonly fetchEndMs: number;
  readonly errors: number;
  readonly settledSamplesMs: ReadonlyArray<number>;
}

const summarize = (
  workload: string,
  render: RenderPath,
  samples: ReadonlyArray<Sample>,
  pageErrors: number,
): Row => {
  const ok = samples.filter((sample) => !sample.timedOut && sample.settled >= 0);
  const settled = ok.map((sample) => sample.settled);
  const round = (value: number) => Math.round(value * 10) / 10;
  const median = (pick: (sample: Sample) => number, from = ok) =>
    round(quantile(from.map(pick), 0.5));
  const fetched = ok.filter((sample) => sample.fetched >= 0);
  return {
    workload,
    render,
    samples: ok.length,
    contentMs: round(
      quantile(
        ok.map((sample) => sample.content),
        0.5,
      ),
    ),
    settledMs: round(quantile(settled, 0.5)),
    settledP90Ms: round(quantile(settled, 0.9)),
    settledMinMs: round(Math.min(...settled)),
    settledMaxMs: round(Math.max(...settled)),
    turnsShown: quantile(
      ok.map((sample) => sample.turns),
      0.5,
    ),
    longestTaskMs: median((sample) => sample.longest),
    scriptMs: median((sample) => sample.scriptMs),
    layoutMs: median((sample) => sample.layoutMs),
    fetches: fetched.length,
    fetchEndMs: median((sample) => sample.fetched, fetched),
    errors: samples.length - ok.length + pageErrors,
    settledSamplesMs: settled.map(round),
  };
};

const WARMUP_SWITCHES = 2;

const measure = async (options: {
  readonly driver: Driver;
  readonly webUrl: string;
  readonly render: RenderPath;
  readonly threads: ReadonlyMap<string, readonly [SeededThread, SeededThread]>;
  readonly samples: number;
  readonly profileDir: string | undefined;
  readonly log: (line: string) => void;
}): Promise<ReadonlyArray<Row>> => {
  const { driver, webUrl, render, threads, samples, profileDir, log } = options;
  const profiled = async (page: Page, row: string, run: () => Promise<void>) => {
    if (profileDir !== undefined) await page.startCpuProfile();
    await run();
    if (profileDir !== undefined) {
      await page.stopCpuProfile(NodePath.join(profileDir, `${row}-${render}.cpuprofile`));
    }
  };
  const rows: Row[] = [];
  const freshPage = async () => {
    const page = await driver.newPage();
    if (render === "gpu") await page.addInitScript(GPU_PROBE_STUB);
    return page;
  };
  const errorsOf = (page: Page) => page.consoleErrors().length;

  for (const [name, [a, b]] of threads) {
    const page = await freshPage();
    await openAsTab(page, webUrl, a);
    await page.eval("localStorage.clear()");
    await openAsTab(page, webUrl, a);
    await openAsTab(page, webUrl, b);
    const taken: Sample[] = [];
    for (let index = 0; index < WARMUP_SWITCHES; index += 1) {
      await switchTo(page, index % 2 === 0 ? a : b);
    }
    await profiled(page, name, async () => {
      for (let index = 0; index < samples; index += 1) {
        taken.push(await switchTo(page, index % 2 === 0 ? a : b));
      }
    });
    rows.push(summarize(name, render, taken, errorsOf(page)));
    log(`  ${name}/${render} warm done`);
    await page.close();
  }

  const light = threads.get("light")?.[0];
  const heavy = threads.get("heavy");
  if (light !== undefined && heavy !== undefined) {
    const page = await freshPage();
    await openAsTab(page, webUrl, heavy[0]);
    await page.eval("localStorage.clear()");
    await openAsTab(page, webUrl, heavy[0]);
    await openAsTab(page, webUrl, heavy[1]);
    const taken: Sample[] = [];
    while (taken.length < samples) {
      await openAsTab(page, webUrl, light);
      const pair = async () => {
        taken.push(await switchTo(page, heavy[0]));
        taken.push(await switchTo(page, heavy[1]));
      };
      await (taken.length === 0 ? profiled(page, "heavy-cold", pair) : pair());
    }
    rows.push(summarize("heavy-cold", render, taken, errorsOf(page)));
    log(`  heavy-cold/${render} done`);
    await page.close();
  }
  return rows;
};

const format = (rows: ReadonlyArray<Row>): string => {
  const header = [
    "workload",
    "render",
    "n",
    "content p50",
    "settled p50",
    "settled p90",
    "settled range",
    "turns shown",
    "longest task",
    "script",
    "layout+style",
    "detail fetch end",
    "errors",
  ];
  const body = rows.map((row) => [
    row.workload,
    row.render,
    String(row.samples),
    `${row.contentMs} ms`,
    `${row.settledMs} ms`,
    `${row.settledP90Ms} ms`,
    `${row.settledMinMs}-${row.settledMaxMs} ms`,
    String(row.turnsShown),
    `${row.longestTaskMs} ms`,
    `${row.scriptMs} ms`,
    `${row.layoutMs} ms`,
    row.fetches === 0 ? "cached" : `${row.fetchEndMs} ms (${row.fetches}/${row.samples})`,
    String(row.errors),
  ]);
  const widths = header.map((cell, column) =>
    Math.max(cell.length, ...body.map((line) => line[column]?.length ?? 0)),
  );
  const line = (cells: ReadonlyArray<string>) =>
    cells.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join("  ");
  return [line(header), ...body.map(line)].join("\n");
};

const main = async (argv: ReadonlyArray<string>): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      web: { type: "string", default: "dist" },
      samples: { type: "string", default: "15" },
      json: { type: "string" },
      "cpu-profile": { type: "string" },
    },
    strict: true,
  });
  if (values.web !== "dist" && values.web !== "vite") {
    throw new Error(`--web must be dist or vite (got ${values.web})`);
  }
  const web: WebMode = values.web;
  const samples = Number.parseInt(values.samples, 10);
  if (!Number.isInteger(samples) || samples < 1) {
    throw new Error(`--samples must be a positive whole number (got ${values.samples})`);
  }
  if (Driver.available() === null) throw new Error("No Chromium found; set SCUTTLE_CHROMIUM_PATH.");
  const log = (line: string) => console.error(line);
  const h = await startHarness({
    web,
    home: "isolated",
    startupProbes: false,
    keepTemp: false,
    log: () => undefined,
  });
  const driver = Driver.launch();
  try {
    const webUrl = h.webUrl ?? h.serverUrl;
    const fx = await setupFixture(h);
    const threads = new Map<string, readonly [SeededThread, SeededThread]>();
    for (const workload of WORKLOADS) {
      log(`seeding ${workload.name} (${workload.turns} turns x 2 threads)`);
      threads.set(workload.name, [
        await seedThread(h, fx, workload, "A"),
        await seedThread(h, fx, workload, "B"),
      ]);
    }
    const rows: Row[] = [];
    for (const render of RENDER_PATHS) {
      log(`measuring ${render} path`);
      rows.push(
        ...(await measure({
          driver,
          webUrl,
          render,
          threads,
          samples,
          profileDir: values["cpu-profile"],
          log,
        })),
      );
    }
    console.log(format(rows));
    if (values.json !== undefined) {
      NodeFS.writeFileSync(values.json, `${JSON.stringify({ web, samples, rows }, null, 2)}\n`);
    }
    return rows.some((row) => row.errors > 0 || row.samples === 0) ? 1 : 0;
  } finally {
    await driver.close();
    await h.stop();
  }
};

if (import.meta.main) {
  try {
    process.exit(await main(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    process.exit(1);
  }
}
