import { describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../../..");
const COMMIT = "0123456789abcdef0123456789abcdef01234567";

const runVersion = (run: number) => `0.6.1-nightly.${run}.20270102`;
const setupOf = (run: number) => `Scuttle_${runVersion(run)}_x64-setup.exe`;
const liveManifest = (run: number) =>
  JSON.stringify({
    version: runVersion(run),
    notes: "previous nightly",
    pub_date: "2027-01-02T00:00:00Z",
    platforms: { "windows-x86_64": entry(setupOf(run)) },
  });

const entry = (file: string) => ({
  signature: `sig of ${file}`,
  url: `https://github.com/aidan-neel/scuttle/releases/download/nightly/${file}`,
});
const appImage = entry(`Scuttle_${runVersion(3)}_amd64.AppImage`);
const FRAGMENTS = [
  { platform: "windows-x86_64", targets: { "windows-x86_64": entry(setupOf(3)) } },
  {
    platform: "darwin-aarch64",
    targets: { "darwin-aarch64": entry(`Scuttle_${runVersion(3)}_aarch64.app.tar.gz`) },
  },
  {
    platform: "linux-x86_64",
    targets: {
      "linux-x86_64": appImage,
      "linux-x86_64-appimage": appImage,
      "linux-x86_64-deb": entry(`Scuttle_${runVersion(3)}_amd64.deb`),
    },
  },
];

const FAKE_GH = `#!/bin/sh
set -eu
case "$*" in
  "release view"*)
    [ "$FAKE_EXISTS" = "yes" ] || { echo 'release not found' >&2; exit 1; }
    [ "$FAKE_FAIL" != "view" ] || { echo 'HTTP 502' >&2; exit 1; }
    cat "$FAKE_DIR/assets"
    exit 0 ;;
  "release download"*)
    [ "$FAKE_FAIL" != "download" ] || exit 1
    cp "$FAKE_DIR/live.json" "$7/latest.json"
    exit 0 ;;
esac
line=""
for arg in "$@"; do line="$line \${arg##*/}"; done
echo "$line" >> "$FAKE_DIR/calls"
if [ "$line" = " release upload nightly latest.json --clobber" ]; then
  rm -f "$FAKE_DIR/live.json"
  if [ "$FAKE_FAIL" = "latest.json" ] && [ ! -e "$FAKE_DIR/failed" ]; then
    touch "$FAKE_DIR/failed"
    exit 1
  fi
  cp "$4" "$FAKE_DIR/live.json"
  exit 0
fi
case "$FAKE_FAIL" in
  "") ;;
  *) case "$line" in *"$FAKE_FAIL"*) exit 1 ;; esac ;;
esac
`;

const publish = (fake: {
  readonly exists: boolean;
  readonly fragments?: typeof FRAGMENTS;
  readonly failOn?: string;
  readonly liveRun?: number;
  readonly missing?: string;
  readonly repo?: string;
}) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-nightly-publish-"));
  try {
    const updater = NodePath.join(dir, "updater");
    const artifacts = NodePath.join(dir, "artifacts");
    NodeFS.mkdirSync(updater);
    NodeFS.mkdirSync(artifacts);
    NodeFS.writeFileSync(NodePath.join(dir, "gh"), FAKE_GH, { mode: 0o755 });
    NodeFS.writeFileSync(NodePath.join(dir, "calls"), "");
    const live = NodePath.join(dir, "live.json");
    if (fake.exists) NodeFS.writeFileSync(live, liveManifest(fake.liveRun ?? 2));
    NodeFS.writeFileSync(
      NodePath.join(dir, "assets"),
      `${setupOf(1)}\n${setupOf(2)}\n${setupOf(3)}\nlatest.json\n`,
    );
    for (const fragment of FRAGMENTS) {
      for (const { url, signature } of Object.values(fragment.targets)) {
        const file = NodePath.basename(url);
        if (file !== fake.missing) NodeFS.writeFileSync(NodePath.join(artifacts, file), "bytes");
        if (`${file}.sig` !== fake.missing)
          NodeFS.writeFileSync(NodePath.join(artifacts, `${file}.sig`), signature);
      }
    }
    for (const fragment of fake.fragments ?? FRAGMENTS) {
      NodeFS.writeFileSync(
        NodePath.join(updater, `updater-${fragment.platform}.json`),
        JSON.stringify(fragment),
      );
    }

    const script = "scripts/release/publish-nightly.sh";
    const result = Bun.spawnSync(
      [
        "sh",
        script,
        runVersion(3),
        COMMIT,
        updater.replaceAll("\\", "/"),
        artifacts.replaceAll("\\", "/"),
      ],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          PATH: `${dir}${NodePath.delimiter}${process.env.PATH}`,
          GH_REPO: fake.repo ?? "aidan-neel/scuttle",
          GH_TOKEN: "fake",
          FAKE_DIR: dir,
          FAKE_EXISTS: fake.exists ? "yes" : "no",
          FAKE_FAIL: fake.failOn ?? "",
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const calls = NodeFS.readFileSync(NodePath.join(dir, "calls"), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
    return {
      exitCode: result.exitCode,
      stderr: result.stderr.toString(),
      calls,
      manifest: NodeFS.existsSync(live) ? NodeFS.readFileSync(live, "utf8") : null,
    };
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

describe.skipIf(!Bun.which("sh"))("publish-nightly.sh", () => {
  test("uploads the build, moves the tag, publishes latest.json, and prunes last", () => {
    const { exitCode, calls, stderr, manifest } = publish({ exists: true });

    expect(exitCode, stderr).toBe(0);
    expect(manifest).toContain(runVersion(3));
    expect(calls).toEqual([
      expect.stringContaining(`release upload nightly Scuttle_${runVersion(3)}_`),
      `api -X PATCH nightly -f sha=${COMMIT} -F force=true --silent`,
      expect.stringContaining("release edit nightly --prerelease --latest=false"),
      "release upload nightly latest.json --clobber",
      `release delete-asset nightly ${setupOf(1)} --yes`,
    ]);
  });

  test("creates the prerelease on the first run", () => {
    const { exitCode, calls } = publish({ exists: false });

    expect(exitCode).toBe(0);
    expect(calls[0]).toStartWith(
      `release create nightly --prerelease --latest=false --target ${COMMIT}`,
    );
  });

  test("leaves the release alone when a platform is missing", () => {
    const { exitCode, calls } = publish({ exists: true, fragments: FRAGMENTS.slice(0, 2) });

    expect(exitCode).not.toBe(0);
    expect(calls).toEqual([]);
  });

  test.each([setupOf(3), `${setupOf(3)}.sig`])("rejects a missing %s", (missing) => {
    const { exitCode, calls, stderr } = publish({ exists: true, missing });
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain(missing);
    expect(calls).toEqual([]);
  });

  test("rejects URLs from a different repository", () => {
    const { exitCode, calls, stderr } = publish({ exists: true, repo: "another/scuttle" });
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain("point outside");
    expect(calls).toEqual([]);
  });

  test.each([3, 10])("rejects reruns when run %i is live", (liveRun) => {
    const { exitCode, calls, stderr } = publish({ exists: true, liveRun });
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain("must be newer");
    expect(calls).toEqual([]);
  });

  test.each(["view", "download"])("stops on a failed release %s", (failOn) => {
    const { exitCode, calls } = publish({ exists: true, failOn });
    expect(exitCode).not.toBe(0);
    expect(calls).toEqual([]);
  });

  test("keeps the live build when a newer upload never went live", () => {
    const { exitCode, calls } = publish({ exists: true, liveRun: 1 });
    expect(exitCode).toBe(0);
    expect(calls.at(-1)).toBe(`release delete-asset nightly ${setupOf(2)} --yes`);
    expect(calls).not.toContain(`release delete-asset nightly ${setupOf(1)} --yes`);
  });

  test("does not replace the feed when GitHub refuses to move the tag", () => {
    const { exitCode, calls, manifest } = publish({ exists: true, failOn: "PATCH" });
    expect(exitCode).not.toBe(0);
    expect(calls.at(-1)).toContain("PATCH");
    expect(manifest).toBe(liveManifest(2));
  });

  test("restores the live manifest and skips pruning if the replacement fails", () => {
    const { exitCode, calls, manifest } = publish({ exists: true, failOn: "latest.json" });

    expect(exitCode).not.toBe(0);
    expect(calls.slice(-2)).toEqual(Array(2).fill("release upload nightly latest.json --clobber"));
    expect(manifest).toBe(liveManifest(2));
  });
});
