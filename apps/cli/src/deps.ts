export interface ServeRequest {
  host: string;
  port: number;
  stateDir: string;
  seedCwdProject: boolean;
}

export interface ServeCallbacks {
  readonly onBinaryUpdated?: (version: string) => void;
}

export interface RunningServer {
  port: number;
  authToken: string;
  handlesHeartbeats?: boolean;
  isBusy?: () => Promise<boolean>;
  stop: () => Promise<void>;
}

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface CliDeps {
  fetch: typeof fetch;
  env: Readonly<Record<string, string | undefined>>;
  homeDir: string;
  stdin: AsyncIterable<string | Uint8Array>;
  stdout: (text: string) => void;
  /** Whether stdout is a terminal, so a secret printed there does not end up in a log. */
  interactive: boolean;
  stderr: (text: string) => void;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  now: () => number;
  random: () => number;
  hostname: string;
  username: string;
  uid: number;
  platform: string;
  arch: string;
  version: string;
  selfCommand: readonly string[];
  signal: AbortSignal;
  spawnDetached: (command: readonly string[], logFile: string) => number;
  kill: (pid: number, signal: NodeJS.Signals | 0) => void;
  exec: (command: readonly string[]) => Promise<ExecResult>;
  cwd: string;
  webUiEmbedded: boolean;
  startServer: (request: ServeRequest, callbacks?: ServeCallbacks) => Promise<RunningServer>;
  openUrl: (url: string) => Promise<boolean>;
}

export const say = (deps: CliDeps, line = ""): void => deps.stdout(`${line}\n`);

export const warn = (deps: CliDeps, line: string): void => deps.stderr(`${line}\n`);
