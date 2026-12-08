import { describe, expect, test } from "bun:test";
import {
  buildUpdaterFragment,
  mergeUpdaterManifest,
  parseUpdaterManifest,
  type UpdaterFragment,
} from "../../../scripts/release/updater.ts";
import {
  readCargoPackageVersion,
  setCargoPackageVersion,
} from "../../../scripts/release/version.ts";

const ASSETS = [
  "Scuttle_0.6.0_x64-setup.exe",
  "Scuttle_0.6.0_x64-setup.exe.sig",
  "Scuttle_0.6.0_aarch64.dmg",
  "Scuttle.app.tar.gz",
  "Scuttle.app.tar.gz.sig",
  "Scuttle_0.6.0_amd64.AppImage",
  "Scuttle_0.6.0_amd64.AppImage.sig",
  "Scuttle_0.6.0_amd64.deb",
];

const fragmentFor = (platform: UpdaterFragment["platform"], tag = "v0.6.0") =>
  buildUpdaterFragment({
    platform,
    assets: ASSETS,
    readSignature: (asset) => `sig of ${asset}\n`,
    repo: "aidan-neel/scuttle",
    tag,
  });

describe("buildUpdaterFragment", () => {
  test("points each platform at its updater asset and trims the signature", () => {
    expect(fragmentFor("windows-x86_64")).toEqual({
      platform: "windows-x86_64",
      signature: "sig of Scuttle_0.6.0_x64-setup.exe",
      url: "https://github.com/aidan-neel/scuttle/releases/download/v0.6.0/Scuttle_0.6.0_x64-setup.exe",
    });
    expect(fragmentFor("darwin-aarch64").url).toEndWith("/v0.6.0/Scuttle.app.tar.gz");
    expect(fragmentFor("linux-x86_64").url).toEndWith("/v0.6.0/Scuttle_0.6.0_amd64.AppImage");
  });

  test("fails when the signature is missing, so an unsigned build never ships", () => {
    expect(() =>
      buildUpdaterFragment({
        platform: "linux-x86_64",
        assets: ASSETS,
        readSignature: () => null,
        repo: "aidan-neel/scuttle",
        tag: "v0.6.0",
      }),
    ).toThrow("Scuttle_0.6.0_amd64.AppImage.sig is missing");
  });

  test("fails when the platform's asset is absent", () => {
    expect(() =>
      buildUpdaterFragment({
        platform: "windows-x86_64",
        assets: ["Scuttle_0.6.0_amd64.deb"],
        readSignature: () => "sig",
        repo: "aidan-neel/scuttle",
        tag: "v0.6.0",
      }),
    ).toThrow("found 0");
  });
});

describe("mergeUpdaterManifest", () => {
  const pubDate = new Date("2026-12-08T12:00:00.000Z");
  const all = [
    fragmentFor("windows-x86_64"),
    fragmentFor("darwin-aarch64"),
    fragmentFor("linux-x86_64"),
  ];

  test("writes the Tauri v2 latest.json schema for every platform", () => {
    const manifest = mergeUpdaterManifest({
      tag: "v0.6.0",
      pubDate,
      fragments: all,
      requireAll: true,
    });
    expect(manifest.version).toBe("0.6.0");
    expect(manifest.notes).toBe("Scuttle v0.6.0");
    expect(manifest.pub_date).toBe("2026-12-08T12:00:00.000Z");
    expect(Object.keys(manifest.platforms)).toEqual([
      "windows-x86_64",
      "darwin-aarch64",
      "linux-x86_64",
    ]);
    expect(parseUpdaterManifest(JSON.parse(JSON.stringify(manifest)))).toEqual(manifest);
  });

  test("writes prerelease manifests too, since the Beta track reads them", () => {
    const fragments = all.map((fragment) => ({
      ...fragment,
      url: fragment.url.replace("v0.6.0", "v0.7.0-rc.1"),
    }));
    const manifest = mergeUpdaterManifest({
      tag: "v0.7.0-rc.1",
      pubDate,
      fragments,
      requireAll: true,
    });
    expect(manifest.version).toBe("0.7.0-rc.1");
  });

  test("refuses to publish a manifest that leaves a platform without an update", () => {
    expect(() =>
      mergeUpdaterManifest({
        tag: "v0.6.0",
        pubDate,
        fragments: all.slice(0, 2),
        requireAll: true,
      }),
    ).toThrow("missing linux-x86_64");
  });

  test("swaps a rebuilt platform into the existing manifest of the same version", () => {
    const base = mergeUpdaterManifest({ tag: "v0.6.0", pubDate, fragments: all, requireAll: true });
    const rebuilt = { ...fragmentFor("linux-x86_64"), signature: "new linux sig" };
    const patched = mergeUpdaterManifest({
      tag: "v0.6.0",
      pubDate,
      fragments: [rebuilt],
      base,
      requireAll: true,
    });
    expect(patched.platforms["linux-x86_64"]?.signature).toBe("new linux sig");
    expect(patched.platforms["windows-x86_64"]).toEqual(base.platforms["windows-x86_64"]);
  });

  test("drops platforms from an older version's manifest and rejects foreign URLs", () => {
    const old = mergeUpdaterManifest({ tag: "v0.6.0", pubDate, fragments: all, requireAll: true });
    const next = mergeUpdaterManifest({
      tag: "v0.6.1",
      pubDate,
      fragments: [fragmentFor("linux-x86_64", "v0.6.1")],
      base: old,
      requireAll: false,
    });
    expect(Object.keys(next.platforms)).toEqual(["linux-x86_64"]);
    expect(() =>
      mergeUpdaterManifest({ tag: "v0.6.1", pubDate, fragments: all, requireAll: false }),
    ).toThrow("point outside v0.6.1");
  });
});

describe("Cargo package version", () => {
  const toml = `[package]
name = "scuttle-desktop"
version = "0.5.1"
edition.workspace = true

[dependencies]
tauri = { version = "2.9.0", features = [] }
`;

  test("reads and sets only the [package] version", () => {
    expect(readCargoPackageVersion(toml)).toBe("0.5.1");
    const next = setCargoPackageVersion(toml, "0.6.0");
    expect(readCargoPackageVersion(next)).toBe("0.6.0");
    expect(next).toContain('tauri = { version = "2.9.0"');
  });

  test("explains that an inherited workspace version cannot be synced", () => {
    expect(() => setCargoPackageVersion("[package]\nversion.workspace = true\n", "0.6.0")).toThrow(
      "Set an explicit version",
    );
  });
});
