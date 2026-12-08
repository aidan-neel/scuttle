import { describe, expect, test } from "bun:test";
import {
  formatRepoFileRef,
  parseRepoFileRef,
} from "../../../src/components/thread/repoFileRefs.ts";

describe("parseRepoFileRef", () => {
  test.each([
    ["README.md", "README.md", null],
    ["AGENTS.md", "AGENTS.md", null],
    ["package.json", "package.json", null],
    ["apps/web/src/App.tsx", "apps/web/src/App.tsx", null],
    ["apps/server/src/foo.ts:42", "apps/server/src/foo.ts", 42],
    ["apps/server/src/foo.ts:42:7", "apps/server/src/foo.ts", 42],
    ["docs/guide.md#L12", "docs/guide.md", 12],
    ["./scripts/e2e/run.ts", "scripts/e2e/run.ts", null],
    [".github/workflows/ci.yml", ".github/workflows/ci.yml", null],
    ["crates/scuttle-native/Cargo.toml", "crates/scuttle-native/Cargo.toml", null],
    ["apps/desktop/Dockerfile", "apps/desktop/Dockerfile", null],
    ["src/foo.test.tsx", "src/foo.test.tsx", null],
    ["packages/@scope/pkg/index.ts", "packages/@scope/pkg/index.ts", null],
  ])("reads %p as a file", (text, path, line) => {
    expect(parseRepoFileRef(text)).toEqual({ path, line });
  });

  test.each([
    "const x = 1",
    "bun run check",
    "turn.status",
    "console.log",
    "process.env",
    "JSON.parse",
    "Effect.gen",
    "effect/Schema",
    "@scuttle/contracts",
    "--force",
    "-v.ts",
    "https://example.com/README.md",
    "file:///etc/hosts.txt",
    "/etc/hosts.txt",
    "~/notes.md",
    "../secrets.json",
    "apps/../../etc/passwd.txt",
    "apps//web.ts",
    "src/*.ts",
    "src/{a,b}.ts",
    "$HOME/x.ts",
    "a b.md",
    " README.md",
    "C:\\repo\\a.ts",
    ".env",
    ".env.local",
    "v1.2.3",
    "e.g.",
    "foo.ts:0",
    "Node.js",
    "Next.js",
    "README",
    "",
    `${"a/".repeat(130)}x.ts`,
  ])("leaves %p as ordinary code", (text) => {
    expect(parseRepoFileRef(text)).toBeNull();
  });

  test("formats a file reference with its line", () => {
    expect(formatRepoFileRef({ path: "a/b.ts", line: 9 })).toBe("a/b.ts:9");
    expect(formatRepoFileRef({ path: "README.md", line: null })).toBe("README.md");
  });
});
