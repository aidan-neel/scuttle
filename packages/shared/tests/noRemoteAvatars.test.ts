import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const RETIRED_PROVIDER = ["dice", "bear"].join("");

const trackedFiles = (): ReadonlyArray<string> => {
  const result = Bun.spawnSync(["git", "ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: REPO_ROOT,
  });
  if (result.exitCode !== 0) throw new Error(`git ls-files failed: ${result.stderr.toString()}`);

  return result.stdout
    .toString()
    .split("\n")
    .filter((path) => path.length > 0);
};

describe("bot avatars", () => {
  test("never reference the retired remote avatar provider anywhere in the repo", async () => {
    const offenders: Array<string> = [];

    for (const path of trackedFiles()) {
      const file = Bun.file(`${REPO_ROOT}${path}`);
      if (!(await file.exists()) || file.size > 5_000_000) continue;
      if (path.toLowerCase().includes(RETIRED_PROVIDER)) offenders.push(path);
      else if ((await file.text()).toLowerCase().includes(RETIRED_PROVIDER)) offenders.push(path);
    }

    expect(offenders).toEqual([]);
  });
});
