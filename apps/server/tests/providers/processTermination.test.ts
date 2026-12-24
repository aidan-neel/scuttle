import { describe, expect, it } from "bun:test";
import { terminateProcess } from "../../src/providers/processTermination.ts";

const spawnChild = (script: string) =>
  Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "ignore" });

const waitForReady = async (stdout: ReadableStream<Uint8Array>) => {
  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes("ready")) {
    const { done, value } = await reader.read();
    if (done) throw new Error("Child exited before signalling ready.");
    text += decoder.decode(value, { stream: true });
  }
  reader.releaseLock();
};

describe("terminateProcess", () => {
  // Windows has no SIGTERM to ignore: the first kill already ends the process.
  it.skipIf(process.platform === "win32")(
    "escalates to SIGKILL when the process ignores SIGTERM past the grace period",
    async () => {
      const child = spawnChild(
        `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); console.log("ready");`,
      );
      await waitForReady(child.stdout);

      terminateProcess(child, 100);
      await child.exited;

      expect(child.signalCode).toBe("SIGKILL");
    },
  );

  it("stops at SIGTERM when the process exits within the grace period", async () => {
    const child = spawnChild(`setInterval(() => {}, 1000); console.log("ready");`);
    await waitForReady(child.stdout);

    terminateProcess(child, 5_000);
    await child.exited;

    expect(child.signalCode).toBe("SIGTERM");
  });
});
