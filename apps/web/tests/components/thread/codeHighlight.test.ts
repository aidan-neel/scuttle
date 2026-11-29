import { describe, expect, test } from "bun:test";
import { highlightCodeTokens, normalizeCodeLanguage } from "@/components/thread/codeHighlight.ts";

describe("codeHighlight", () => {
  test("normalizes common language aliases and rejects unsupported ones", () => {
    expect(normalizeCodeLanguage("ts")).toBe("typescript");
    expect(normalizeCodeLanguage("TSX title=demo.tsx")).toBe("tsx");
    expect(normalizeCodeLanguage("sh")).toBe("bash");
    expect(normalizeCodeLanguage("rs")).toBe("rust");
    expect(normalizeCodeLanguage("py")).toBe("python");
    expect(normalizeCodeLanguage("unknown-lang-xyz")).toBeNull();
    expect(normalizeCodeLanguage("")).toBeNull();
  });

  test("tokenizes TypeScript in dark and light themes with distinct syntax colors", async () => {
    const darkLines = await highlightCodeTokens("const value = 42;", "ts", "dark");
    const lightLines = await highlightCodeTokens("const value = 42;", "ts", "light");
    expect(darkLines).not.toBeNull();
    expect(lightLines).not.toBeNull();
    expect(darkLines![0]!.some((tok) => tok.content === "const" && tok.color !== undefined)).toBe(
      true,
    );
    const darkKeyword = darkLines![0]!.find((tok) => tok.content === "const")?.color;
    const lightKeyword = lightLines![0]!.find((tok) => tok.content === "const")?.color;
    expect(darkKeyword).not.toBe(lightKeyword);
  });
});
