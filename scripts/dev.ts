import * as NodePath from "node:path";
import { devServerOptions, superviseDevServer } from "./dev-server-supervisor.ts";
import { runTogether } from "./run-together.ts";

const root = NodePath.resolve(import.meta.dir, "..");
const options = devServerOptions(root, process.env);
const server = superviseDevServer(options);

if (process.platform === "win32") {
  const web = Bun.spawn(
    ["node", "node_modules/vite/bin/vite.js", "--strictPort", "--clearScreen", "false"],
    {
      cwd: NodePath.join(root, "apps/web"),
      env: {
        ...process.env,
        SCUTTLE_SERVER_PROXY_TARGET:
          process.env.SCUTTLE_SERVER_PROXY_TARGET ?? new URL(options.healthUrl).origin,
      },
      stdin: "pipe",
      stdout: "inherit",
      stderr: "inherit",
    },
  );
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    server.stop();
    if (web.exitCode === null) web.kill();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  process.on("exit", stop);
  const code = await web.exited;
  server.stop();
  process.exit(stopped ? 0 : code);
}

await runTogether([["bun", "--filter", "@scuttle/web", "dev"]]);
