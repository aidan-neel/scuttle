import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import { StdioJsonRpcProcess } from "../../src/providers/stdioJsonRpc.ts";
import { IS_WINDOWS } from "../support/platform.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

describe("StdioJsonRpcProcess.finish", () => {
  // Only Windows locks the folder a process runs in.
  it.skipIf(!IS_WINDOWS)("leaves the provider's folder free to delete", async () => {
    const cwd = temp.make("scuttle-rpc-finish-");
    const started = Promise.withResolvers<void>();
    const rpc = new StdioJsonRpcProcess({
      command: process.execPath,
      args: ["-e", 'console.log(\'{"method":"ready"}\'); setInterval(() => {}, 1000)'],
      cwd,
      onNotification: () => started.resolve(),
    });
    await started.promise;

    await rpc.finish();
    NodeFS.rmdirSync(cwd);

    expect(NodeFS.existsSync(cwd)).toBe(false);
  });
});
