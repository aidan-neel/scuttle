import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const RETIRED_PROVIDER = ["dice", "bear"].join("");
const NO_MATCH = 1;

const gitLines = (...args: ReadonlyArray<string>): ReadonlyArray<string> => {
  const result = Bun.spawnSync(["git", ...args], { cwd: REPO_ROOT });
  const foundNothing = args[0] === "grep" && result.exitCode === NO_MATCH;
  if (result.exitCode !== 0 && !foundNothing) {
    throw new Error(`git ${args[0]} failed: ${result.stderr.toString()}`);
  }

  return result.stdout
    .toString()
    .split("\n")
    .filter((line) => line.length > 0);
};

describe("bot avatars", () => {
  test("never reference the retired remote avatar provider anywhere in the repo", () => {
    const paths = gitLines("ls-files", "--cached", "--others", "--exclude-standard");
    const named = paths.filter((path) => path.toLowerCase().includes(RETIRED_PROVIDER));
    const mentioning = gitLines(
      "grep",
      "--untracked",
      "--ignore-case",
      "--fixed-strings",
      "--files-with-matches",
      RETIRED_PROVIDER,
    );

    expect(paths.length).toBeGreaterThan(0);
    expect([...named, ...mentioning]).toEqual([]);
  });
});
