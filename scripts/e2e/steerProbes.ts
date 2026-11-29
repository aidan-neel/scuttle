import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { Page } from "./cdpDriver.ts";
import { asNumber, asRecord, isRecord } from "./json.ts";
import { js } from "./scenarioKit.ts";

const bubblesFor = (message: string) =>
  `[...document.querySelectorAll("article[data-turn-id] div.whitespace-pre-wrap")].filter((el) => el.textContent === ${js(message)})`;

// Samples every frame, so a bubble that blinks out between two polls is still caught.
export const installBubbleSampler = (page: Page, message: string) =>
  page.eval(`(() => {
    const s = { enterAt: null, firstSeenAt: null, frames: 0, missingFrames: 0, maxCopies: 0 };
    window.__steer = s;
    window.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && s.enterAt === null) s.enterAt = performance.now();
    }, true);
    const tick = () => {
      if (s.enterAt !== null) {
        const copies = ${bubblesFor(message)}.length;
        if (copies > 0 && s.firstSeenAt === null) s.firstSeenAt = performance.now();
        if (s.firstSeenAt !== null) {
          s.frames += 1;
          if (copies === 0) s.missingFrames += 1;
          s.maxCopies = Math.max(s.maxCopies, copies);
        }
      }
      requestAnimationFrame(tick);
    };
    tick();
  })()`);

export const readBubbleSamples = async (page: Page) => {
  const s = asRecord(await page.eval("window.__steer"), "steerSamples");
  const latencyMs =
    typeof s.enterAt === "number" && typeof s.firstSeenAt === "number"
      ? Math.round(s.firstSeenAt - s.enterAt)
      : null;
  return {
    latencyMs,
    frames: asNumber(s.frames, "frames"),
    missingFrames: asNumber(s.missingFrames, "missingFrames"),
    maxCopies: asNumber(s.maxCopies, "maxCopies"),
  };
};

const summaryOf = (turnId: string) =>
  `document.querySelector(${js(`article[data-turn-id="${turnId}"] button .sr-only`)})?.textContent ?? ""`;

export const workSummary = async (page: Page, turnId: string) =>
  String(await page.eval(summaryOf(turnId)));

// Samples every frame: a wrong header that flashes during the handover lasts only a moment.
export const installSummarySampler = (page: Page, turnId: string) =>
  page.eval(`(() => {
    const seen = new Set();
    window.__summaries = seen;
    const tick = () => {
      const text = ${summaryOf(turnId)};
      if (text) seen.add(text);
      requestAnimationFrame(tick);
    };
    tick();
  })()`);

export const readSummarySamples = async (page: Page): Promise<ReadonlyArray<string>> => {
  const value = await page.eval("[...window.__summaries]");
  return Array.isArray(value) ? value.map(String) : [];
};

export const bubbleOnTop = async (page: Page, message: string) => {
  const found = asRecord(
    await page.eval(`(() => {
      const el = ${bubblesFor(message)}[0];
      if (!el) return { visible: false, reason: "bubble not in the DOM" };
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(r.height / 2, 12));
      return { visible: el === hit || el.contains(hit), top: r.top, bottom: r.bottom, viewport: innerHeight };
    })()`),
    "bubbleOnTop",
  );
  return { ...found, visible: found.visible === true };
};

export const gluedSentences = (markdown: string): ReadonlyArray<string> => {
  const prose = markdown.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ");
  return [...prose.matchAll(/[a-z0-9)\]][.!?:](?=[A-Z][a-z])/g)].map((match) =>
    prose.slice(Math.max(0, match.index - 30), match.index + 30),
  );
};

export const leakedProcesses = (sleepSeconds: number): ReadonlyArray<string> =>
  Bun.spawnSync(["pgrep", "-af", `time\\.sleep\\(${sleepSeconds}\\)`], { stdout: "pipe" })
    .stdout.toString()
    .split("\n")
    .filter((line) => line.length > 0);

const textsOf = (entry: unknown): ReadonlyArray<string> => {
  if (!isRecord(entry) || entry.type !== "assistant" || !isRecord(entry.message)) return [];
  const content = entry.message.content;
  if (!Array.isArray(content)) return [];
  return content.flatMap((block) =>
    isRecord(block) && block.type === "text" && typeof block.text === "string"
      ? [block.text.trim()]
      : [],
  );
};

// Claude Code's own session log is the ground truth for where each text block began.
export const sessionTextBlocks = (sessionId: string): ReadonlyArray<string> => {
  const root = NodePath.join(NodeOS.homedir(), ".claude", "projects");
  if (!NodeFS.existsSync(root)) return [];
  for (const dir of NodeFS.readdirSync(root)) {
    const file = NodePath.join(root, dir, `${sessionId}.jsonl`);
    if (!NodeFS.existsSync(file)) continue;
    return NodeFS.readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .flatMap((line) => textsOf(JSON.parse(line)))
      .filter((text) => text.length > 0);
  }
  return [];
};

export const unseparatedBlocks = (message: string, blocks: ReadonlyArray<string>) => {
  const glued: string[] = [];
  let matched = 0;
  let cursor = 0;
  for (const block of blocks) {
    const index = message.indexOf(block, cursor);
    if (index === -1) continue;
    matched += 1;
    cursor = index + block.length;
    const before = message.slice(0, index);
    if (index > 0 && !/\n[ \t]*\n[ \t]*$/.test(before)) {
      glued.push(message.slice(Math.max(0, index - 40), index + 40));
    }
  }
  return { matched, glued };
};
