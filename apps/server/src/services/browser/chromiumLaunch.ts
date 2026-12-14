import * as NodeFS from "node:fs";
import { chromiumProfileDir } from "./chromiumProcess.ts";
import { findChromiumExecutable } from "./findChromium.ts";

// A first launch on a cold machine, such as a fresh CI runner, can take longer than 15s.
export const CHROMIUM_LAUNCH_TIMEOUT_MS = 45_000;

export interface RunningBrowser {
  readonly proc: ReturnType<typeof Bun.spawn>;
  readonly httpBase: string;
  readonly userDataDir: string;
}

const waitForDevToolsPort = async (
  stderr: ReadableStream<Uint8Array>,
  timeoutMs = CHROMIUM_LAUNCH_TIMEOUT_MS,
): Promise<string> => {
  const reader = stderr.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const remaining = Math.max(50, deadline - Date.now());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      reader.read(),
      new Promise<{ readonly done: true; readonly value: undefined }>((resolve) => {
        timer = setTimeout(() => resolve({ done: true, value: undefined }), remaining);
      }),
    ]).finally(() => clearTimeout(timer));
    if (result.value) {
      buf += decoder.decode(result.value, { stream: true });
      const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(buf);
      if (match?.[1]) {
        void (async () => {
          try {
            while (!(await reader.read()).done) {
              // Drain remaining stderr so Chromium never blocks on a full pipe.
            }
          } catch {}
        })();
        return `http://127.0.0.1:${match[1]}`;
      }
    }
    if (result.done) break;
  }
  throw new Error(`Chromium did not expose a DevTools endpoint within ${timeoutMs}ms.`);
};

export const buildChromiumLaunchArgs = (
  executable: string,
  userDataDir: string,
  extraArgs: ReadonlyArray<string> = [],
): string[] => [
  executable,
  "--headless=new",
  "--mute-audio",
  "--no-sandbox",
  "--disable-gpu",
  "--disable-dev-shm-usage",
  "--disable-background-networking",
  "--no-first-run",
  "--no-default-browser-check",
  "--remote-debugging-address=127.0.0.1",
  "--remote-debugging-port=0",
  `--user-data-dir=${userDataDir}`,
  ...extraArgs,
];

const CHROMIUM_EXIT_GRACE_MS = 2_000;

const exitedWithin = (proc: RunningBrowser["proc"], ms: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined;

  return Promise.race([
    proc.exited.then(() => true),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), ms);
    }),
  ]).finally(() => clearTimeout(timer));
};

export const stopBrowser = async (browser: RunningBrowser): Promise<void> => {
  try {
    browser.proc.kill("SIGTERM");
  } catch {}
  if (!(await exitedWithin(browser.proc, CHROMIUM_EXIT_GRACE_MS))) {
    try {
      browser.proc.kill("SIGKILL");
    } catch {}
    await exitedWithin(browser.proc, CHROMIUM_EXIT_GRACE_MS);
  }
  try {
    NodeFS.rmSync(browser.userDataDir, { recursive: true, force: true });
  } catch {}
};

export const launchChromium = async (
  extraArgs: ReadonlyArray<string> = [],
  onSpawn?: (proc: RunningBrowser["proc"]) => void,
): Promise<RunningBrowser> => {
  const executable = findChromiumExecutable();
  if (!executable) {
    throw new Error(
      "No Chromium/Chrome executable found. Install Chromium or set SCUTTLE_CHROMIUM_PATH.",
    );
  }
  const userDataDir = chromiumProfileDir(process.pid);
  NodeFS.mkdirSync(userDataDir, { recursive: true });

  const proc = Bun.spawn(buildChromiumLaunchArgs(executable, userDataDir, extraArgs), {
    // Keep TMPDIR short so Chromium's Unix domain socket never hits SUN_LEN limits.
    env: { ...process.env, TMPDIR: "/tmp" },
    stdout: "ignore",
    stderr: "pipe",
    windowsHide: true,
  });
  onSpawn?.(proc);

  try {
    return { proc, httpBase: await waitForDevToolsPort(proc.stderr), userDataDir };
  } catch (error) {
    try {
      proc.kill("SIGKILL");
    } catch {}
    try {
      NodeFS.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
    throw error;
  }
};
