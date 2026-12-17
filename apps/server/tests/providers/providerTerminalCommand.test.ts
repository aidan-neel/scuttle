import { describe, expect, it } from "bun:test";
import { terminalLoginCommand } from "../../src/providers/providerTerminalCommand.ts";

describe("terminalLoginCommand", () => {
  const base = { OTHER: "x" };

  it("keeps the bare command for an instance that matches the server environment", () => {
    expect(
      terminalLoginCommand({
        command: "agy",
        env: { ...base },
        baseEnv: base,
        platform: "linux",
      }),
    ).toBe("agy");
  });

  it("prefixes instance home variables with POSIX quoting", () => {
    const command = terminalLoginCommand({
      command: "agy",
      env: { ...base, GEMINI_HOME: "/data/it's/agy", TMPDIR: "/tmp/x", GEMINI_API_KEY: "AIza" },
      baseEnv: base,
      platform: "linux",
    });

    expect(command).toBe("GEMINI_HOME='/data/it'\\''s/agy' agy");
  });

  it("uses PowerShell assignments on Windows", () => {
    const command = terminalLoginCommand({
      command: "opencode auth login",
      env: { XDG_CONFIG_HOME: "C:\\d\\config", XDG_DATA_HOME: "C:\\d\\data" },
      baseEnv: {},
      platform: "win32",
    });

    expect(command).toBe(
      "$env:XDG_CONFIG_HOME='C:\\d\\config'; $env:XDG_DATA_HOME='C:\\d\\data'; opencode auth login",
    );
  });

  it("passes VIBE_HOME for an isolated Mistral Vibe setup", () => {
    const command = terminalLoginCommand({
      command: "vibe --setup",
      env: { VIBE_HOME: "/data/vibe-work" },
      baseEnv: {},
      platform: "linux",
    });

    expect(command).toBe("VIBE_HOME='/data/vibe-work' vibe --setup");
  });

  it("passes GROK_HOME for an isolated Grok Build login", () => {
    const command = terminalLoginCommand({
      command: "grok login",
      env: { GROK_HOME: "/data/grok-work" },
      baseEnv: {},
      platform: "linux",
    });

    expect(command).toBe("GROK_HOME='/data/grok-work' grok login");
  });

  it("skips variables the server already has with the same value", () => {
    expect(
      terminalLoginCommand({
        command: "agy",
        env: { GEMINI_HOME: "/h" },
        baseEnv: { GEMINI_HOME: "/h" },
        platform: "linux",
      }),
    ).toBe("agy");
  });
});
