import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ProviderConfig } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { createAcpAdapter } from "../../src/providers/acpAdapter.ts";
import { StdioJsonRpcProcess } from "../../src/providers/stdioJsonRpc.ts";
import { writeFakeScript } from "../support/fakeProvider.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const waitForFile = async (path: string): Promise<void> => {
  const deadline = Date.now() + 3_000;
  while (!NodeFS.existsSync(path)) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${path}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const acpConfig = (binaryPath: string): ProviderConfig => ({
  id: ProviderId.make("opencode"),
  kind: "opencode",
  name: "OpenCode",
  enabled: true,
  binaryPath,
  launchArgs: "",
});

const writeHangingAcpAgent = (dir: string, markerPath: string): string =>
  writeFakeScript(
    dir,
    "fake-hanging-acp",
    `
import * as NodeFS from "node:fs";
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
const reply = (id, result) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  if (msg.method === "initialize") return reply(msg.id, { protocolVersion: 1 });
  if (msg.method === "session/new") return reply(msg.id, { sessionId: "acp-long" });
  if (msg.method === "session/set_config_option") return reply(msg.id, {});
  if (msg.method === "session/prompt") {
    NodeFS.writeFileSync(${JSON.stringify(markerPath)}, "started");
    return;
  }
  reply(msg.id, {});
});
`,
  );

describe("ACP long-running prompt timeouts", () => {
  const temp = useTempDirs();

  it("keeps a null-timeout JSON-RPC request pending until its response arrives and still enforces finite timeouts", async () => {
    const dir = temp.make("scuttle-rpc-null-timeout-");
    const scriptPath = writeFakeScript(
      dir,
      "fake-jsonrpc",
      `
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  if (msg.method === "slow") {
    setTimeout(() => {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { ok: "slow" } }) + "\\n");
    }, 80);
  }
});
`,
    );
    const rpc = new StdioJsonRpcProcess({ command: scriptPath, args: [], cwd: dir });
    try {
      await expect(rpc.request("slow", {}, null)).resolves.toEqual({ ok: "slow" });
      await expect(rpc.request("never", {}, 25)).rejects.toThrow(/timed out after 25ms/);
    } finally {
      await rpc.close();
    }
  });

  it("rejects a null-timeout request cleanly when the JSON-RPC process exits", async () => {
    const dir = temp.make("scuttle-rpc-null-exit-");
    const scriptPath = writeFakeScript(
      dir,
      "fake-jsonrpc-exit",
      `
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  if (msg.method === "hang") setTimeout(() => process.exit(7), 40);
});
`,
    );
    const rpc = new StdioJsonRpcProcess({ command: scriptPath, args: [], cwd: dir });
    try {
      await expect(rpc.request("hang", {}, null)).rejects.toThrow(/exited with code 7/);
    } finally {
      await rpc.close();
    }
  });

  it("aborts an ACP turn waiting on a long prompt without a reply", async () => {
    const dir = temp.make("scuttle-acp-abort-");
    const markerPath = NodePath.join(dir, "prompt-started");
    const scriptPath = writeHangingAcpAgent(dir, markerPath);
    const controller = new AbortController();
    const turn = createAcpAdapter("opencode", 100).runTurn({
      config: acpConfig(scriptPath),
      cwd: dir,
      prompt: "work for hours",
      model: "default",
      runtimeMode: "auto",
      interactionMode: "default",
      signal: controller.signal,
      emit: () => {},
    });
    await waitForFile(markerPath);
    const start = Date.now();
    controller.abort();
    await expect(turn).rejects.toThrow(/exited|closed/i);
    expect(Date.now() - start).toBeGreaterThanOrEqual(80);
    expect(Date.now() - start).toBeLessThan(3000);
  });

  it("rejects an ACP turn cleanly when the child process exits mid-prompt", async () => {
    const dir = temp.make("scuttle-acp-exit-");
    const scriptPath = writeFakeScript(
      dir,
      "fake-exiting-acp",
      `
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
const reply = (id, result) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  if (msg.method === "initialize") return reply(msg.id, { protocolVersion: 1 });
  if (msg.method === "session/new") return reply(msg.id, { sessionId: "acp-exit" });
  if (msg.method === "session/prompt") process.exit(5);
  reply(msg.id, {});
});
`,
    );
    await expect(
      createAcpAdapter("opencode").runTurn({
        config: acpConfig(scriptPath),
        cwd: dir,
        prompt: "work for hours",
        model: "default",
        runtimeMode: "auto",
        interactionMode: "default",
        signal: new AbortController().signal,
        emit: () => {},
      }),
    ).rejects.toThrow(/exited with code 5/);
  });
});
