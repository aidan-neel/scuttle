import { describe, expect, it } from "bun:test";
import { buildWslServerLaunchScript, buildWslSignalArgs } from "../src/bun/wslBackend.ts";

describe("signalling the WSL server", () => {
  it("signals through the distro's shell builtin rather than a kill binary", async () => {
    const target = Bun.spawn(["sleep", "30"]);
    const args = buildWslSignalArgs("Ubuntu", target.pid, "SIGTERM");

    expect(args.slice(0, 4)).toEqual(["wsl.exe", "-d", "Ubuntu", "--exec"]);
    expect(args.slice(4, 7)).toEqual(["sh", "-c", 'kill -s "$1" "$2"']);
    await Bun.spawn(args.slice(4)).exited;
    await target.exited;

    expect(target.signalCode).toBe("SIGTERM");
  });

  it("reports the server pid before the bundle is copied into the distro", () => {
    const lines = buildWslServerLaunchScript({
      serverScriptWin: "C:\\App\\wsl-server\\server.mjs",
      channel: "stable",
      preferredPort: 4312,
      runtimeCacheKey: "build1",
    }).split("\n");

    expect(lines.indexOf('echo "SCUTTLE_SERVER_PID $$"')).toBeLessThan(
      lines.findIndex((line) => line.startsWith("RUNTIME_ROOT=")),
    );
  });
});
