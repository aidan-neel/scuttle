import * as FS from "node:fs";
import * as Path from "node:path";
import * as Schema from "effect/Schema";
import { HEALTH_PATH } from "../../auth/serverToken.ts";
import type { desktopBuild } from "../../config.ts";
import { buildStaticAssetCache } from "../../staticAssets.ts";
import { computeWebBuildId } from "../updateHelpers.ts";

export const resolveBunBinary = () =>
  /^(scuttle-)?bun(\.exe)?$/i.test(Path.basename(process.execPath)) ? process.execPath : "bun";

export const outputTail = (text: string) => text.slice(-16000);

const drain = async (stream: ReadableStream<Uint8Array>, append: (chunk: string) => void) => {
  const decoder = new TextDecoder();
  for await (const chunk of stream) append(decoder.decode(chunk, { stream: true }));
  append(decoder.decode());
};

const run = async (cwd: string, args: string[]) => {
  const child = Bun.spawn([resolveBunBinary(), ...args], {
    cwd,
    windowsHide: true,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 600_000,
    killSignal: "SIGKILL",
  });
  let output = "";
  const append = (text: string) => {
    output = outputTail(output + text);
  };
  const [code] = await Promise.all([
    child.exited,
    drain(child.stdout, append),
    drain(child.stderr, append),
  ]);
  if (code !== 0) throw new Error(`bun ${args[0]} exited with code ${code}.\n${output}`);
  return output;
};

const ensureDependencies = async (checkoutDir: string) => {
  if (!FS.existsSync(Path.join(checkoutDir, "node_modules")))
    await run(checkoutDir, ["install", "--frozen-lockfile"]);
};

export const buildStagedWeb = async (checkoutDir: string, outDir: string) => {
  await ensureDependencies(checkoutDir);
  const output = await run(Path.join(checkoutDir, "apps/web"), [
    "run",
    "build",
    "--outDir",
    outDir,
    "--emptyOutDir",
  ]);
  if (!buildStaticAssetCache(outDir)?.indexFilePath)
    throw new Error("Web build produced no readable index.html.\n" + output);

  return { webDistDir: outDir, webBuildId: computeWebBuildId(outDir), output };
};

export const buildStagedServer = async (
  checkoutDir: string,
  outDir: string,
  build: typeof desktopBuild,
) => {
  await ensureDependencies(checkoutDir);
  FS.mkdirSync(outDir, { recursive: true });
  const bundle = (entry: string, path: string) =>
    run(checkoutDir, [
      "build",
      "apps/server/src/" + entry,
      "--target=bun",
      "--format=esm",
      ...(build ? ["--define=__SCUTTLE_DESKTOP_BUILD__=" + JSON.stringify(build)] : []),
      "--outfile=" + path,
    ]);
  const serverScriptPath = Path.join(outDir, "server.mjs");
  const server = await bundle("main.ts", serverScriptPath);
  const bridge = await bundle("mcp/stdioBridge.ts", Path.join(outDir, "stdioBridge.mjs"));

  return { serverScriptPath, output: outputTail(server + bridge) };
};

const decodeReady = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      port: Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 65535 })),
    }),
  ),
);

const probe = async (serverScriptPath: string, dir: string, append: (chunk: string) => void) => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("SCUTTLE_")) delete env[key];

  const child = Bun.spawn([resolveBunBinary(), serverScriptPath], {
    cwd: Path.dirname(Path.dirname(serverScriptPath)),
    windowsHide: true,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...env,
      SCUTTLE_HOST: "127.0.0.1",
      SCUTTLE_PORT: "0",
      SCUTTLE_PORT_FALLBACK: "1",
      SCUTTLE_DB_PATH: Path.join(dir, "state.sqlite"),
      SCUTTLE_DATA_DIR: dir,
      SCUTTLE_SEED_CWD_PROJECT: "0",
      SCUTTLE_GITHUB_ISSUE_SYNC: "off",
      SCUTTLE_AUTO_UPDATE: "0",
      SCUTTLE_EXIT_ON_STDIN_EOF: "1",
      SCUTTLE_TELEMETRY: "off",
    },
  });
  const ready = Promise.withResolvers<number>();
  let buffer = "";
  const stdout = drain(child.stdout, (text) => {
    append(text);
    buffer = outputTail(buffer + text);
    const json = /SCUTTLE_SERVER_READY ([^\n]+)\n/.exec(buffer)?.[1];
    if (!json) return;
    const value = decodeReady(json);
    if (value._tag === "Some") ready.resolve(value.value.port);
  });
  const stderr = drain(child.stderr, append);
  const controller = new AbortController();
  const deadline = setTimeout(
    () => controller.abort(new Error("Server preflight timed out after 12 seconds.")),
    12000,
  );

  try {
    const port = await Promise.race([
      ready.promise,
      child.exited.then((code) => {
        throw new Error(`Server exited with code ${code} before readiness.`);
      }),
      new Promise<never>((_, reject) =>
        controller.signal.addEventListener("abort", () => reject(controller.signal.reason)),
      ),
    ]);
    const response = await fetch(`http://127.0.0.1:${port}${HEALTH_PATH}`, {
      signal: controller.signal,
      redirect: "error",
    });
    await response.body?.cancel();
    if (response.status !== 200) throw new Error(`Health check returned HTTP ${response.status}.`);
  } finally {
    clearTimeout(deadline);
    child.stdin.end();
    const kill = setTimeout(() => child.kill("SIGKILL"), 1500);
    await child.exited;
    clearTimeout(kill);
    await Promise.all([stdout, stderr]);
  }
};

type PreflightResult = { ok: true; output: string } | { ok: false; error: string; output: string };
export const preflightStagedServer = async (
  serverScriptPath: string,
  preflightDir: string,
): Promise<PreflightResult> => {
  FS.mkdirSync(preflightDir);
  let output = "";
  try {
    await probe(serverScriptPath, preflightDir, (chunk) => {
      output = outputTail(output + chunk);
    });
    return { ok: true, output };
  } catch (cause) {
    return { ok: false, error: String(cause), output };
  } finally {
    await FS.promises.rm(preflightDir, { recursive: true, force: true, maxRetries: 4 });
  }
};

export const pruneStagedBuilds = async (
  buildsRoot: string,
  keepGenerationIds: ReadonlySet<string>,
) => {
  if (!FS.existsSync(buildsRoot)) return;
  for (const entry of await FS.promises.readdir(buildsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || keepGenerationIds.has(entry.name)) continue;
    await FS.promises.rm(Path.join(buildsRoot, entry.name), {
      recursive: true,
      force: true,
      maxRetries: 3,
    });
  }
};

export const selfDevBuilder = {
  buildStagedWeb,
  buildStagedServer,
  preflightStagedServer,
  pruneStagedBuilds,
};
export type SelfDevBuilder = typeof selfDevBuilder;
