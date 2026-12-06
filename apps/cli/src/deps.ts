export interface ServeRequest {
  host: string;
  port: number;
  stateDir: string;
  seedCwdProject: boolean;
}

export interface RunningServer {
  port: number;
  stop: () => Promise<void>;
}

export interface CliDeps {
  fetch: typeof fetch;
  env: Readonly<Record<string, string | undefined>>;
  homeDir: string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  now: () => number;
  hostname: string;
  platform: string;
  arch: string;
  version: string;
  selfCommand: readonly string[];
  signal: AbortSignal;
  spawnDetached: (command: readonly string[], logFile: string) => number;
  kill: (pid: number, signal: NodeJS.Signals | 0) => void;
  cwd: string;
  webUiEmbedded: boolean;
  startServer: (request: ServeRequest) => Promise<RunningServer>;
  openUrl: (url: string) => Promise<boolean>;
}

export const say = (deps: CliDeps, line = ""): void => deps.stdout(`${line}\n`);

export const warn = (deps: CliDeps, line: string): void => deps.stderr(`${line}\n`);
