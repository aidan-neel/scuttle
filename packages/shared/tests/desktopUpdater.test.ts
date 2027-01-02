import { describe, expect, test } from "bun:test";
import {
  buildUpdaterFragment,
  mergeUpdaterManifest,
  parseUpdaterFragment,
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
  "Scuttle_0.6.0_amd64.deb.sig",
];

const releaseUrl = (asset: string) =>
  `https://github.com/aidan-neel/scuttle/releases/download/v0.6.0/${asset}`;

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
      targets: {
        "windows-x86_64": {
          signature: "sig of Scuttle_0.6.0_x64-setup.exe",
          url: releaseUrl("Scuttle_0.6.0_x64-setup.exe"),
        },
      },
    });
    expect(fragmentFor("darwin-aarch64").targets["darwin-aarch64"]?.url).toBe(
      releaseUrl("Scuttle.app.tar.gz"),
    );
  });

  test("gives Linux .deb installs a .deb and everything else the AppImage", () => {
    const appImage = {
      signature: "sig of Scuttle_0.6.0_amd64.AppImage",
      url: releaseUrl("Scuttle_0.6.0_amd64.AppImage"),
    };
    expect(fragmentFor("linux-x86_64").targets).toEqual({
      "linux-x86_64": appImage,
      "linux-x86_64-appimage": appImage,
      "linux-x86_64-deb": {
        signature: "sig of Scuttle_0.6.0_amd64.deb",
        url: releaseUrl("Scuttle_0.6.0_amd64.deb"),
      },
    });
  });

  test("fails when the .deb signature is missing, so .deb installs never get AppImage bytes", () => {
    expect(() =>
      buildUpdaterFragment({
        platform: "linux-x86_64",
        assets: ASSETS,
        readSignature: (asset) => (asset.endsWith(".deb") ? null : "sig"),
        repo: "aidan-neel/scuttle",
        tag: "v0.6.0",
      }),
    ).toThrow("Scuttle_0.6.0_amd64.deb.sig is missing");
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

describe("parseUpdaterFragment", () => {
  test("reads back what the fragment command wrote", () => {
    const fragment = fragmentFor("linux-x86_64");
    expect(parseUpdaterFragment(JSON.parse(JSON.stringify(fragment)))).toEqual(fragment);
  });

  test("rejects a Linux fragment without its .deb target", () => {
    const { "linux-x86_64-deb": _deb, ...targets } = fragmentFor("linux-x86_64").targets;
    expect(() => parseUpdaterFragment({ platform: "linux-x86_64", targets })).toThrow(
      "linux-x86_64-deb",
    );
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
      "linux-x86_64-appimage",
      "linux-x86_64-deb",
    ]);
    expect(parseUpdaterManifest(JSON.parse(JSON.stringify(manifest)))).toEqual(manifest);
  });

  test("writes prerelease manifests too, since the Beta track reads them", () => {
    const fragments = [
      fragmentFor("windows-x86_64", "v0.7.0-rc.1"),
      fragmentFor("darwin-aarch64", "v0.7.0-rc.1"),
      fragmentFor("linux-x86_64", "v0.7.0-rc.1"),
    ];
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
    const rebuilt = buildUpdaterFragment({
      platform: "linux-x86_64",
      assets: ASSETS,
      readSignature: (asset) => `new sig of ${asset}`,
      repo: "aidan-neel/scuttle",
      tag: "v0.6.0",
    });
    const patched = mergeUpdaterManifest({
      tag: "v0.6.0",
      pubDate,
      fragments: [rebuilt],
      base,
      requireAll: true,
    });
    expect(patched.platforms["linux-x86_64"]?.signature).toBe(
      "new sig of Scuttle_0.6.0_amd64.AppImage",
    );
    expect(patched.platforms["linux-x86_64-deb"]?.signature).toBe(
      "new sig of Scuttle_0.6.0_amd64.deb",
    );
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
    expect(Object.keys(next.platforms)).toEqual([
      "linux-x86_64",
      "linux-x86_64-appimage",
      "linux-x86_64-deb",
    ]);
    expect(() =>
      mergeUpdaterManifest({ tag: "v0.6.1", pubDate, fragments: all, requireAll: false }),
    ).toThrow("point outside v0.6.1");
  });
});

describe("nightly updater manifest", () => {
  const pubDate = new Date("2027-01-02T12:00:00.000Z");
  const version = "0.6.1-nightly.42.20270102";
  const nightlyFragments = (built: string) =>
    (["windows-x86_64", "darwin-aarch64", "linux-x86_64"] as const).map((platform) =>
      buildUpdaterFragment({
        platform,
        assets: [
          `Scuttle_${built}_x64-setup.exe`,
          `Scuttle_${built}_aarch64.app.tar.gz`,
          `Scuttle_${built}_amd64.AppImage`,
          `Scuttle_${built}_amd64.deb`,
        ],
        readSignature: (asset) => `sig of ${asset}`,
        repo: "aidan-neel/scuttle",
        tag: "nightly",
      }),
    );
  const merge = (options: {
    readonly tag?: string;
    readonly nightlyVersion?: string;
    readonly fragments?: readonly UpdaterFragment[];
  }) =>
    mergeUpdaterManifest({
      tag: "nightly",
      fragments: nightlyFragments(version),
      pubDate,
      requireAll: true,
      ...options,
    });

  test("carries the stamped version and points every platform at the nightly tag", () => {
    const manifest = merge({ nightlyVersion: version });

    expect(manifest.version).toBe(version);
    expect(Object.keys(manifest.platforms)).toHaveLength(5);
    expect(manifest.platforms["darwin-aarch64"]?.url).toBe(
      `https://github.com/aidan-neel/scuttle/releases/download/nightly/Scuttle_${version}_aarch64.app.tar.gz`,
    );
  });

  test("rejects files from another nightly build or another release", () => {
    const earlier = nightlyFragments("0.6.1-nightly.41.20270102");
    expect(() => merge({ nightlyVersion: version, fragments: earlier })).toThrow(
      `point outside ${version}`,
    );
    expect(() =>
      merge({ nightlyVersion: version, fragments: [fragmentFor("windows-x86_64")] }),
    ).toThrow(`point outside ${version}`);
  });

  test.each(["windows-x86_64", "darwin-aarch64"] as const)("rejects a .deb for %s", (target) => {
    const fragments = nightlyFragments(version);
    const deb = fragments.find(({ platform }) => platform === "linux-x86_64")!.targets[
      "linux-x86_64-deb"
    ]!;
    fragments.push({ platform: target, targets: { [target]: deb } });
    expect(() => merge({ nightlyVersion: version, fragments })).toThrow(target);
  });

  test("rejects an unversioned macOS archive, which a later build would overwrite", () => {
    const fragments = [...nightlyFragments(version), fragmentFor("darwin-aarch64", "nightly")];
    expect(() => merge({ nightlyVersion: version, fragments })).toThrow("darwin-aarch64");
  });

  test("refuses to publish without every platform", () => {
    const fragments = nightlyFragments(version).slice(0, 2);
    expect(() => merge({ nightlyVersion: version, fragments })).toThrow("missing linux-x86_64");
  });

  test("needs a nightly version for the nightly tag and refuses one for a release tag", () => {
    expect(() => merge({})).toThrow("needs a version");
    expect(() => merge({ nightlyVersion: "0.6.1-rc.1" })).toThrow("is not a nightly version");
    expect(() => merge({ tag: "v0.6.0", nightlyVersion: version })).toThrow("not v0.6.0");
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
