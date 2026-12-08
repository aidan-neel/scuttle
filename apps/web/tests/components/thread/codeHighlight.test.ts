import { describe, expect, test } from "bun:test";
import { createInlineTransport } from "@/components/thread/codeHighlightTransport.ts";
import { normalizeCodeLanguage } from "@/components/thread/codeLanguages.ts";

describe("codeHighlight", () => {
  test("normalizes common language aliases and rejects unsupported ones", () => {
    expect(normalizeCodeLanguage("ts")).toBe("typescript");
    expect(normalizeCodeLanguage("TSX title=demo.tsx")).toBe("tsx");
    expect(normalizeCodeLanguage("sh")).toBe("bash");
    expect(normalizeCodeLanguage("rs")).toBe("rust");
    expect(normalizeCodeLanguage("py")).toBe("python");
    expect(normalizeCodeLanguage("txt")).toBeNull();
    expect(normalizeCodeLanguage("unknown-lang-xyz")).toBeNull();
    expect(normalizeCodeLanguage("")).toBeNull();
  });

  test("tokenizes TypeScript in dark and light themes with distinct syntax colors", async () => {
    const transport = createInlineTransport();
    const code = "const value = 42;";
    const darkLines = await transport.highlight({ code, lang: "typescript", mode: "dark" });
    const lightLines = await transport.highlight({ code, lang: "typescript", mode: "light" });
    const darkKeyword = darkLines?.[0]?.find((tok) => tok.content === "const")?.color;
    const lightKeyword = lightLines?.[0]?.find((tok) => tok.content === "const")?.color;

    expect(darkKeyword).toBeDefined();
    expect(lightKeyword).toBeDefined();
    expect(darkKeyword).not.toBe(lightKeyword);
  });

  test("keeps every character and line while merging adjacent same-color tokens", async () => {
    const code = "import { a, b } from 'x';\n\nexport const y = a + b;";
    const lines = await createInlineTransport().highlight({
      code,
      lang: "typescript",
      mode: "dark",
    });
    const text = lines?.map((line) => line.map((tok) => tok.content).join("")).join("\n");

    expect(text).toBe(code);
    for (const line of lines ?? []) {
      line.forEach((tok, index) => {
        if (index > 0) expect(tok.color).not.toBe(line[index - 1]?.color);
      });
    }
  });
});
