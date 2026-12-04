import { describe, expect, test } from "bun:test";
import { formatAgentName } from "../src/agentName.ts";

describe("formatAgentName", () => {
  test.each([
    ["sivir-ui", "Sivir UI"],
    ["t3-cli", "T3 CLI"],
    ["my-api", "My API"],
    ["docs-api", "Docs API"],
    ["mcp-server", "MCP Server"],
    ["llm_eval-ci", "LLM Eval CI"],
    ["db-ops", "DB Ops"],
    ["next-js-ssr", "Next JS SSR"],
    ["ts-sdk", "TS SDK"],
    ["ux-qa", "UX QA"],
  ])("uppercases known acronym segments in %p", (slug, name) => {
    expect(formatAgentName(slug, "Bot")).toBe(name);
  });

  test.each([
    ["scuttle", "Scuttle"],
    ["my-app", "My App"],
    ["web-app", "Web App"],
    ["go-server", "Go Server"],
    ["to-do", "To Do"],
    ["v2", "V2"],
    ["my-app-v2", "My App V2"],
  ])("title-cases ordinary segments in %p", (slug, name) => {
    expect(formatAgentName(slug, "Bot")).toBe(name);
  });

  test("title-cases short ordinary words that look like acronyms", () => {
    const words = ["go", "to", "in", "on", "of", "by", "at", "up", "do", "my", "be", "as", "is"];
    const more = ["or", "an", "it", "no", "so", "we", "web", "app", "ops"];

    for (const word of [...words, ...more]) {
      expect(formatAgentName(word, "Bot")).toBe(word.charAt(0).toUpperCase() + word.slice(1));
    }
  });

  test("gives platform names their own casing", () => {
    expect(formatAgentName("ios-app", "Bot")).toBe("iOS App");
    expect(formatAgentName("macos-menu", "Bot")).toBe("macOS Menu");
  });

  test("matches acronyms case-insensitively and keeps other segments' inner casing", () => {
    expect(formatAgentName("Sivir-Ui", "Bot")).toBe("Sivir UI");
    expect(formatAgentName("myApp API", "Bot")).toBe("MyApp API");
  });

  test("splits on dashes, underscores and whitespace runs", () => {
    expect(formatAgentName("  sivir__ui -- api  ", "Bot")).toBe("Sivir UI API");
  });

  test("returns the fallback when the project name has no words", () => {
    expect(formatAgentName("", "Bot")).toBe("Bot");
    expect(formatAgentName(" -_ ", "Agent")).toBe("Agent");
  });
});
