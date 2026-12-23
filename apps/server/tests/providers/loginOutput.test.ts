import { describe, expect, it } from "bun:test";
import {
  lastMeaningfulLine,
  parseLoginOutput,
  redactSecrets,
  safeErrorLine,
  stripAnsi,
  truncate,
} from "../../src/providers/loginOutput.ts";

const CLAUDE_OUTPUT = [
  "Opening browser to sign in…",
  "If the browser didn't open, visit:",
  "https://claude.ai/oauth/authorize?code=true&client_id=abc-123&state=xyz",
  "Paste code here if prompted >",
].join("\n");

const CODEX_OUTPUT = [
  "Starting local login server on http://localhost:1455.",
  "If your browser did not open, navigate to this URL to authenticate:",
  "",
  "https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_1&redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback",
  "",
  "On a remote or headless machine? Use `codex login --device-auth` instead.",
].join("\n");

const COPILOT_OUTPUT = [
  "To authenticate, visit https://github.com/login/device and enter code ABCD-1234.",
  "Waiting for authorization...",
].join("\n");

describe("parseLoginOutput", () => {
  it("extracts the claude URL and recognises the paste-code prompt", () => {
    const parsed = parseLoginOutput(CLAUDE_OUTPUT);

    expect(parsed.url).toBe(
      "https://claude.ai/oauth/authorize?code=true&client_id=abc-123&state=xyz",
    );
    expect(parsed.code).toBeNull();
    expect(parsed.acceptsCode).toBe(true);
    expect(parsed.message).toBe("Finish signing in in your browser, then paste the code it shows.");
  });

  it("prefers the codex auth URL over the localhost callback server", () => {
    const parsed = parseLoginOutput(CODEX_OUTPUT);

    expect(parsed.url?.startsWith("https://auth.openai.com/oauth/authorize")).toBe(true);
    expect(parsed.url).toContain("redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback");
    expect(parsed.acceptsCode).toBe(false);
  });

  it("returns no URL when only a localhost address is printed", () => {
    const parsed = parseLoginOutput("Starting local login server on https://localhost:1455.");

    expect(parsed.url).toBeNull();
    expect(parsed.message).toBe("Starting local login server on https://localhost:1455.");
  });

  it("extracts the copilot device code and URL without the trailing period", () => {
    const parsed = parseLoginOutput(COPILOT_OUTPUT);

    expect(parsed.url).toBe("https://github.com/login/device");
    expect(parsed.code).toBe("ABCD-1234");
    expect(parsed.acceptsCode).toBe(false);
  });

  it("reads a code printed on its own line after a label", () => {
    const parsed = parseLoginOutput("Enter code: WXYZ-5678\nhttps://example.com/device");

    expect(parsed.code).toBe("WXYZ-5678");
  });

  it("keeps a URL that wraps onto the next line whole", () => {
    const head = `https://claude.ai/oauth/authorize?client_id=${"a".repeat(30)}&state=`;
    const parsed = parseLoginOutput(`Visit:\n${head}\nTAIL123\n\nWaiting...`);

    expect(parsed.url).toBe(`${head}TAIL123`);
  });

  it("does not treat the next prose line as a URL continuation", () => {
    const parsed = parseLoginOutput("https://example.com/a?b=c\nWaiting for you to finish");

    expect(parsed.url).toBe("https://example.com/a?b=c");
  });

  it("ignores ANSI colour and cursor sequences", () => {
    const esc = String.fromCharCode(27);
    const parsed = parseLoginOutput(
      `${esc}[1mVisit${esc}[0m ${esc}[36mhttps://example.com/x${esc}[0m`,
    );

    expect(parsed.url).toBe("https://example.com/x");
  });

  it("falls back to the last meaningful line when nothing actionable appears", () => {
    expect(parseLoginOutput("Booting up\n\nReady when you are\n").message).toBe(
      "Ready when you are",
    );
  });
});

describe("redactSecrets", () => {
  it.each([
    ["anthropic key", "key sk-ant-api03-ABCDEFGHIJKLMNOP end"],
    ["openai key", "key sk-proj-ABCDEFGHIJKLMNOPQRSTUV end"],
    ["google key", "key AIzaSyA1234567890abcdefghijklmn end"],
    ["github pat", "key github_pat_11ABCDEFG0123456789abc end"],
    ["github token", "key ghp_abcdefghijklmnopqrstuvwxyz0123 end"],
    ["bearer token", "Authorization: Bearer abc.def-ghi_jkl123 end"],
    ["hex blob", `digest ${"ab12".repeat(10)} end`],
    ["base64 blob", `blob ${"QUJD".repeat(12)}== end`],
    ["mistral key", `key ${"a".repeat(32)} end`],
    ["xai key", "key xai-ABCDEFGHIJKLMNOP end"],
  ])("removes a %s", (_name, text) => {
    const redacted = redactSecrets(text);

    expect(redacted).toContain("[redacted]");
    expect(redacted).toContain(" end");
    expect(redacted).not.toMatch(/xai-|sk-|AIza|github_pat_|ghp_|abc\.def|ab12ab12|QUJDQUJD/);
  });

  it("leaves ordinary sentences and documentation URLs alone", () => {
    const text =
      "GitHub Copilot CLI was not found. See https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli";

    expect(redactSecrets(text)).toBe(text);
  });

  it("still redacts explicit keys inside URLs", () => {
    expect(redactSecrets("https://example.com/?key=AIzaSyA1234567890abcdefghijklmn")).toBe(
      "https://example.com/?key=[redacted]",
    );
  });
});

describe("text helpers", () => {
  it("truncates long text with an ellipsis", () => {
    expect(truncate("x".repeat(300), 50)).toHaveLength(50);
    expect(truncate("x".repeat(300), 50).endsWith("…")).toBe(true);
    expect(truncate("short", 50)).toBe("short");
  });

  it("builds a single redacted, bounded error line", () => {
    const line = safeErrorLine(
      `bad\n  token sk-ant-api03-ABCDEFGHIJKLMNOP\n${"y".repeat(400)}`,
      80,
    );

    expect(line).not.toContain("\n");
    expect(line).not.toContain("sk-ant");
    expect(line.length).toBeLessThanOrEqual(80);
  });

  it("returns null for the last line of empty output", () => {
    expect(lastMeaningfulLine("\n  \n")).toBeNull();
  });

  it("strips ANSI sequences", () => {
    expect(stripAnsi(`${String.fromCharCode(27)}[31mred${String.fromCharCode(27)}[0m`)).toBe("red");
  });
});
