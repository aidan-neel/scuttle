import { describe, expect, it } from "bun:test";
import { parseWindowsHostDirs, retryInteropLaunch } from "../desktop-wsl.ts";

const VSOCK_TIMEOUT = "<3>WSL (285136 - ) ERROR: UtilAcceptVsock:281: accept4 failed 110";

const results = (...outcomes: Array<{ exitCode: number; stderr?: string; stdout?: string }>) => {
  const calls: number[] = [];
  const run = async () => {
    const outcome = outcomes[Math.min(calls.length, outcomes.length - 1)];
    calls.push(calls.length);
    return {
      stdout: outcome?.stdout ?? "",
      stderr: outcome?.stderr ?? "",
      exitCode: outcome?.exitCode ?? 0,
    };
  };
  return { run, calls };
};

const noSleep = async () => undefined;

describe("retryInteropLaunch", () => {
  it("retries a WSL interop launch timeout and returns the first good result", async () => {
    const { run, calls } = results(
      { exitCode: 1, stderr: VSOCK_TIMEOUT },
      { exitCode: 0, stdout: "C:\\Users\\me" },
    );

    const result = await retryInteropLaunch(run, [1, 1, 1], noSleep);

    expect(result.stdout).toBe("C:\\Users\\me");
    expect(calls).toHaveLength(2);
  });

  it("does not retry an ordinary command failure", async () => {
    const { run, calls } = results({ exitCode: 1, stderr: "INFO: Could not find files" });

    const result = await retryInteropLaunch(run, [1, 1, 1], noSleep);

    expect(result.exitCode).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it("tells the user to restart WSL when every launch times out", async () => {
    const { run, calls } = results({ exitCode: 1, stderr: VSOCK_TIMEOUT });

    await expect(retryInteropLaunch(run, [1, 1], noSleep)).rejects.toThrow("wsl --shutdown");
    expect(calls).toHaveLength(3);
  });
});

describe("parseWindowsHostDirs", () => {
  it("reads the three user folders from one cmd.exe echo", () => {
    const dirs = parseWindowsHostDirs(
      "C:\\Users\\me\\AppData\\Local\r\nC:\\Users\\me\\AppData\\Roaming\r\nC:\\Users\\me\r\n",
    );

    expect(dirs).toEqual({
      localAppDataWin: "C:\\Users\\me\\AppData\\Local",
      appDataWin: "C:\\Users\\me\\AppData\\Roaming",
      userProfileWin: "C:\\Users\\me",
    });
  });

  it("rejects output where a variable was not expanded", () => {
    expect(() => parseWindowsHostDirs("C:\\Local\r\n%APPDATA%\r\nC:\\Users\\me")).toThrow(
      "Windows user folders",
    );
  });
});
