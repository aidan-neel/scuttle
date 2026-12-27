import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { isAlive } from "../support/providerProcessHost.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const temp = useTempDirs();
const PROVIDER_TREE = NodePath.join(import.meta.dir, "../../src/providers/providerTree.ts");

const HOST = `
import { superviseProvider } from ${JSON.stringify(PROVIDER_TREE)};
const provider = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
  stdio: ["ignore", "ignore", "ignore"],
  detached: process.platform !== "win32",
  windowsHide: true,
});
superviseProvider(provider);
console.log(provider.pid);
setInterval(() => {}, 1000);
`;

describe("superviseProvider", () => {
  // The POSIX reaper runs a function's source text, which bundling and minifying rewrite.
  it("ends the provider with a killed server that runs from a minified bundle", async () => {
    const dir = temp.make("scuttle-provider-bundle-");
    const entry = NodePath.join(dir, "host.ts");
    NodeFS.writeFileSync(entry, HOST);
    const build = await Bun.build({
      entrypoints: [entry],
      outdir: NodePath.join(dir, "dist"),
      target: "bun",
      minify: true,
    });
    const bundle = build.outputs[0]!.path;
    const host = Bun.spawn([process.execPath, bundle], { stdout: "pipe", windowsHide: true });
    const { value } = await host.stdout.getReader().read();
    const pid = Number(new TextDecoder().decode(value));
    expect(isAlive(pid)).toBe(true);

    host.kill("SIGKILL");

    await waitUntil(() => !isAlive(pid));
  });
});
