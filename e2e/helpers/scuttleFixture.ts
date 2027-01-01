import { type ChildProcessByStdio, spawn } from "node:child_process";
import * as NodePath from "node:path";
import type { Readable, Writable } from "node:stream";
import { test as base, type Browser, expect, type Page } from "@playwright/test";
import { parseReadyLine, type ScuttleInstance, type WebMode } from "./instance.ts";
import { COMPOSER } from "./ui.ts";

const BOOT_SCRIPT = NodePath.join(import.meta.dirname, "bootHarness.ts");
const BOOT_TIMEOUT_MS = 120_000;
const AUTH_GATE_KEY = "scuttle.authGate.v1";
const DEFAULT_MODEL_KEY = "scuttle.defaultModelSelection.v1";

type HarnessProcess = ChildProcessByStdio<Writable, Readable, Readable>;

const waitForReady = (child: HarnessProcess, logs: string[]) =>
  new Promise<ScuttleInstance>((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(
      () => reject(new Error(`Scuttle harness not ready after ${BOOT_TIMEOUT_MS}ms`)),
      BOOT_TIMEOUT_MS,
    );
    const fail = (reason: string) => {
      clearTimeout(timer);
      reject(new Error(`${reason}\n${logs.join("")}`));
    };

    child.stderr.on("data", (chunk: Buffer) => logs.push(chunk.toString()));
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      for (const line of buffer.split("\n").slice(0, -1)) {
        const instance = parseReadyLine(line);
        if (instance === null) continue;
        clearTimeout(timer);
        resolve(instance);
      }
      buffer = buffer.slice(buffer.lastIndexOf("\n") + 1);
    });
    child.once("error", (err) => fail(`Could not start bun: ${err.message}`));
    child.once("exit", (code) => fail(`Scuttle harness exited early with code ${code}`));
  });

const stopHarness = async (child: HarnessProcess) => {
  if (child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.stdin.end();
  const timer = setTimeout(() => child.kill("SIGKILL"), 15_000);
  await exited;
  clearTimeout(timer);
};

const watchDiagnostics = (page: Page, problems: string[]) => {
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    problems.push(`console.error: ${message.text()} (${message.location().url})`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "failed";
    if (reason === "net::ERR_ABORTED") return;
    problems.push(`requestfailed: ${request.method()} ${request.url()} ${reason}`);
  });
  page.on("response", (response) => {
    if (response.status() < 400) return;
    problems.push(`HTTP ${response.status()}: ${response.request().method()} ${response.url()}`);
  });
};

const seedPage = (page: Page, scuttle: ScuttleInstance) => {
  const model = {
    providerId: scuttle.providerId,
    providerKind: scuttle.providerKind,
    model: scuttle.modelSlug,
  };

  return page.addInitScript(
    ({ authKey, modelKey, modelJson }) => {
      if (localStorage.getItem(authKey) === null) localStorage.setItem(authKey, "guest");
      if (localStorage.getItem(modelKey) === null) localStorage.setItem(modelKey, modelJson);
    },
    { authKey: AUTH_GATE_KEY, modelKey: DEFAULT_MODEL_KEY, modelJson: JSON.stringify(model) },
  );
};

const signedIn = ({ cookieName, cookieValue, serverUrl }: ScuttleInstance) => ({
  cookies: [
    {
      name: cookieName,
      value: cookieValue,
      domain: new URL(serverUrl).hostname,
      path: "/",
      expires: -1,
      httpOnly: true,
      secure: false,
      sameSite: "Lax" as const,
    },
  ],
  origins: [],
});

// A cold Vite server transforms the whole module graph on first load, so warm it before tests time it.
const warmUp = async (browser: Browser, scuttle: ScuttleInstance) => {
  const context = await browser.newContext({ storageState: signedIn(scuttle) });
  try {
    const page = await context.newPage();
    await seedPage(page, scuttle);
    await page.goto(scuttle.webUrl);
    await page.locator(COMPOSER).waitFor({ timeout: BOOT_TIMEOUT_MS });
  } finally {
    await context.close();
  }
};

interface ScuttleWorkerFixtures {
  readonly webMode: WebMode;
  readonly scuttle: ScuttleInstance;
}

export type ScuttleOptions = Pick<ScuttleWorkerFixtures, "webMode">;

export const test = base.extend<object, ScuttleWorkerFixtures>({
  webMode: ["dist", { option: true, scope: "worker" }],

  scuttle: [
    async ({ webMode, browser }, use) => {
      const child = spawn("bun", [BOOT_SCRIPT, webMode], { stdio: ["pipe", "pipe", "pipe"] });
      const logs: string[] = [];
      try {
        const instance = await waitForReady(child, logs);
        await warmUp(browser, instance);
        await use(instance);
      } finally {
        await stopHarness(child);
      }
    },
    { scope: "worker", timeout: 2 * BOOT_TIMEOUT_MS + 20_000 },
  ],

  baseURL: async ({ scuttle }, use) => {
    await use(scuttle.webUrl);
  },

  storageState: async ({ scuttle }, use) => {
    await use(signedIn(scuttle));
  },

  page: async ({ page, scuttle }, use) => {
    const problems: string[] = [];
    await seedPage(page, scuttle);
    watchDiagnostics(page, problems);
    await use(page);
    expect(problems, "no console errors, page errors, or failed requests").toEqual([]);
  },
});

export { expect };
