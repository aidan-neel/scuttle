import { describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../../..");

const entry = (asset: string) => ({
  signature: `sig of ${asset}`,
  url: `https://github.com/aidan-neel/scuttle/releases/download/v0.6.0/${asset}`,
});

const PUBLISHED = {
  version: "0.6.0",
  notes: "Scuttle v0.6.0",
  pub_date: "2026-12-08T12:00:00.000Z",
  platforms: { "darwin-aarch64": entry("Scuttle.app.tar.gz") },
};

const FRAGMENT = {
  platform: "windows-x86_64",
  targets: { "windows-x86_64": entry("Scuttle_0.6.0_x64-setup.exe") },
};

const FAKE_GH = `#!/bin/sh
case "$2 $*" in
  view*isDraft*) echo false ;;
  view*assets*) [ "$FAKE_ASSETS" != "error" ] || exit 1; printf '%s\\n' $FAKE_ASSETS ;;
  download*)
    [ "$FAKE_DOWNLOAD" = "ok" ] || { echo "HTTP 502" >&2; exit 1; }
    while [ "$1" != "--dir" ]; do shift; done
    cp "$FAKE_DIR/published.json" "$2/latest.json" ;;
  upload*)
    shift 3
    for arg in "$@"; do
      [ "$arg" = "--clobber" ] && continue
      cp "$arg" "$FAKE_DIR/uploaded-$(basename "$arg")"
    done ;;
esac
`;

const runPatch = (fake: {
  readonly assets: string;
  readonly download: "ok" | "fail";
  readonly withAssetsDir?: boolean;
}) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-patch-"));
  try {
    NodeFS.writeFileSync(NodePath.join(dir, "gh"), FAKE_GH, { mode: 0o755 });
    NodeFS.writeFileSync(NodePath.join(dir, "published.json"), JSON.stringify(PUBLISHED));
    const fragments = NodePath.join(dir, "updater");
    NodeFS.mkdirSync(fragments);
    NodeFS.writeFileSync(
      NodePath.join(fragments, "updater-windows-x86_64.json"),
      JSON.stringify(FRAGMENT),
    );
    const args = ["sh", "scripts/release/patch-latest-json.sh", "v0.6.0", fragments];
    if (fake.withAssetsDir) {
      const assetsDir = NodePath.join(dir, "release-artifacts");
      NodeFS.mkdirSync(assetsDir);
      NodeFS.writeFileSync(NodePath.join(assetsDir, "Scuttle_0.6.0_x64-setup.exe"), "MZ");
      args.push(assetsDir);
    }

    const result = Bun.spawnSync(args, {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        PATH: `${dir}${NodePath.delimiter}${process.env.PATH}`,
        FAKE_DIR: dir,
        FAKE_ASSETS: fake.assets,
        FAKE_DOWNLOAD: fake.download,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const uploaded = NodePath.join(dir, "uploaded-latest.json");
    const uploadedInstaller = NodeFS.existsSync(
      NodePath.join(dir, "uploaded-Scuttle_0.6.0_x64-setup.exe"),
    );
    return {
      exitCode: result.exitCode,
      uploadedInstaller,
      platforms: NodeFS.existsSync(uploaded)
        ? Object.keys(JSON.parse(NodeFS.readFileSync(uploaded, "utf8")).platforms)
        : null,
    };
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

describe.skipIf(process.platform === "win32")("patch-latest-json.sh", () => {
  test("keeps the other platforms of the published manifest", () => {
    expect(runPatch({ assets: "latest.json", download: "ok" })).toEqual({
      exitCode: 0,
      uploadedInstaller: false,
      platforms: ["windows-x86_64", "darwin-aarch64"],
    });
  });

  test("uploads installers and patched latest.json together when assets-dir is passed", () => {
    expect(runPatch({ assets: "latest.json", download: "ok", withAssetsDir: true })).toEqual({
      exitCode: 0,
      uploadedInstaller: true,
      platforms: ["windows-x86_64", "darwin-aarch64"],
    });
  });

  test("uploads no installer assets when downloading latest.json fails", () => {
    expect(
      runPatch({ assets: "latest.json", download: "fail", withAssetsDir: true }),
    ).toMatchObject({
      uploadedInstaller: false,
      platforms: null,
    });
  });

  test("writes a first manifest when the release has none", () => {
    expect(runPatch({ assets: "SHA256SUMS", download: "fail" })).toEqual({
      exitCode: 0,
      uploadedInstaller: false,
      platforms: ["windows-x86_64"],
    });
  });

  test("uploads nothing when the published manifest cannot be downloaded", () => {
    const result = runPatch({ assets: "latest.json", download: "fail" });
    expect(result.exitCode).not.toBe(0);
    expect(result.platforms).toBeNull();
  });

  test("uploads nothing when the release's assets cannot be listed", () => {
    const result = runPatch({ assets: "error", download: "ok" });
    expect(result.exitCode).not.toBe(0);
    expect(result.platforms).toBeNull();
  });
});
