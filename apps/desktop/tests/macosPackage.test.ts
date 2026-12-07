import { afterEach, describe, expect, it } from "bun:test";
import {
  checkInfoPlist,
  checkMicrophoneUsage,
  checkPayloadChecksum,
  checkSignature,
  checkUpdateFeed,
  checkVolumeEntries,
  expectedInstalledBundleName,
  isArm64,
  macSigningEnv,
  missingEntitlements,
  parseCodesignDetails,
  parseInstallerMetadata,
  parsePayloadChecksum,
  REQUIRED_ENTITLEMENTS,
} from "../../../scripts/desktop-macos.ts";

const LINKER_SIGNED_ONLY = `Executable=/Volumes/Scuttle/Scuttle.app/Contents/MacOS/launcher
Identifier=extractor
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20400 size=3170 flags=0x20002(adhoc,linker-signed) hashes=96+0 location=embedded
Signature=adhoc
Info.plist=not bound
TeamIdentifier=not set
Sealed Resources=none
Internal requirements=none`;

const AD_HOC_BUNDLE = `Executable=/Applications/Scuttle.app/Contents/MacOS/launcher
Identifier=dev.scuttle.app
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20400 size=3290 flags=0x10002(adhoc,runtime) hashes=96+7 location=embedded
Signature=adhoc
Info.plist entries=7
TeamIdentifier=not set
Runtime Version=15.0.0
Sealed Resources version=2 rules=13 files=4
Internal requirements count=0 size=12`;

const DEVELOPER_ID_BUNDLE = `Executable=/Applications/Scuttle.app/Contents/MacOS/launcher
Identifier=dev.scuttle.app
CodeDirectory v=20500 size=3402 flags=0x10000(runtime) hashes=96+7 location=embedded
Authority=Developer ID Application: Example Corp (ABCDE12345)
Authority=Developer ID Certification Authority
Authority=Apple Root CA
TeamIdentifier=ABCDE12345
Sealed Resources version=2 rules=13 files=120`;

const failing = (checks: ReadonlyArray<{ readonly ok: boolean; readonly label: string }>) =>
  checks.filter((check) => !check.ok).map((check) => check.label);

describe("macSigningEnv", () => {
  it("falls back to the ad-hoc identity on macOS when no Developer ID is set", () => {
    expect(macSigningEnv("darwin", {})).toEqual({ ELECTROBUN_DEVELOPER_ID: "-" });
    expect(macSigningEnv("darwin", { ELECTROBUN_DEVELOPER_ID: "  " })).toEqual({
      ELECTROBUN_DEVELOPER_ID: "-",
    });
  });

  it("keeps a configured Developer ID and leaves other platforms alone", () => {
    const id = "Developer ID Application: Example Corp (ABCDE12345)";
    expect(macSigningEnv("darwin", { ELECTROBUN_DEVELOPER_ID: id })).toEqual({
      ELECTROBUN_DEVELOPER_ID: id,
    });
    expect(macSigningEnv("linux", {})).toEqual({});
    expect(macSigningEnv("win32", {})).toEqual({});
  });
});

describe("parseCodesignDetails and checkSignature", () => {
  it("rejects a linker-signed bundle with no sealed resources, as v0.2.0 shipped", () => {
    const details = parseCodesignDetails(LINKER_SIGNED_ONLY);
    expect(details).toEqual({
      signature: { kind: "ad-hoc" },
      hardenedRuntime: false,
      sealedResources: false,
    });
    expect(failing(checkSignature("installer app", details, false))).toEqual([
      "installer app carries a sealed bundle signature",
      "installer app uses the hardened runtime",
    ]);
  });

  it("accepts a sealed ad-hoc bundle unless a Developer ID is required", () => {
    const details = parseCodesignDetails(AD_HOC_BUNDLE);
    expect(details.signature).toEqual({ kind: "ad-hoc" });
    expect(failing(checkSignature("app", details, false))).toEqual([]);
    expect(failing(checkSignature("app", details, true))).toEqual([
      "app is signed with a Developer ID",
    ]);
  });

  it("reads the Developer ID authority and team from a notarizable bundle", () => {
    const details = parseCodesignDetails(DEVELOPER_ID_BUNDLE);
    expect(details).toEqual({
      signature: {
        kind: "developer-id",
        authority: "Developer ID Application: Example Corp (ABCDE12345)",
        teamId: "ABCDE12345",
      },
      hardenedRuntime: true,
      sealedResources: true,
    });
    expect(failing(checkSignature("app", details, true))).toEqual([]);
  });

  it("treats a bundle codesign cannot read as unsigned", () => {
    const details = parseCodesignDetails("Scuttle.app: code object is not signed at all");
    expect(details.signature).toEqual({ kind: "unsigned" });
    expect(failing(checkSignature("app", details, false))).toHaveLength(3);
  });
});

describe("missingEntitlements", () => {
  it("lists every required entitlement that is absent or not true", () => {
    const entitlements = Object.fromEntries(REQUIRED_ENTITLEMENTS.map((key) => [key, true]));
    expect(missingEntitlements(entitlements)).toEqual([]);
    expect(
      missingEntitlements({
        ...entitlements,
        "com.apple.security.cs.allow-jit": false,
        "com.apple.security.device.audio-input": "yes",
      }),
    ).toEqual(["com.apple.security.cs.allow-jit", "com.apple.security.device.audio-input"]);
    expect(missingEntitlements(null)).toEqual([...REQUIRED_ENTITLEMENTS]);
  });
});

describe("checkVolumeEntries", () => {
  it("accepts one app beside an Applications symlink", () => {
    const checks = checkVolumeEntries([
      { kind: "directory", name: "Scuttle.app" },
      { kind: "symlink", name: "Applications", target: "/Applications" },
    ]);
    expect(failing(checks)).toEqual([]);
  });

  it("flags a missing app and an Applications folder that is not a link", () => {
    const checks = checkVolumeEntries([{ kind: "directory", name: "Applications" }]);
    expect(failing(checks)).toEqual([
      "disk image holds exactly one app",
      "disk image links Applications for drag-to-install",
    ]);
  });
});

describe("Info.plist checks", () => {
  const plist = {
    CFBundleExecutable: "launcher",
    CFBundleIdentifier: "dev.scuttle.app",
    CFBundlePackageType: "APPL",
  };

  it("accepts a plist that names its executable and the expected identifier", () => {
    expect(failing(checkInfoPlist("app", plist, "dev.scuttle.app"))).toEqual([]);
  });

  it("flags a missing executable and a mismatched identifier", () => {
    const checks = checkInfoPlist(
      "app",
      { CFBundleIdentifier: "dev.other.app", CFBundlePackageType: "APPL" },
      "dev.scuttle.app",
    );
    expect(failing(checks)).toEqual([
      "app Info.plist names its executable",
      "app Info.plist identifies the app",
    ]);
  });

  it("requires a microphone usage description for dictation", () => {
    expect(checkMicrophoneUsage(plist).ok).toBe(false);
    expect(
      checkMicrophoneUsage({ ...plist, NSMicrophoneUsageDescription: "Voice dictation." }).ok,
    ).toBe(true);
  });
});

const METADATA = {
  identifier: "dev.scuttle.app",
  name: "Scuttle",
  channel: "stable",
  hash: "3nbaj17hylwl1",
};

const UPDATE = {
  schemaVersion: 1,
  identifier: "dev.scuttle.app",
  channel: "stable",
  version: "0.2.0",
  hash: "3nbaj17hylwl1",
  platform: "macos",
  arch: "arm64",
  artifact: { file: "stable-macos-arm64-Scuttle.app.tar.zst" },
};

describe("update feed and installed bundle", () => {
  const archive = "stable-macos-arm64-Scuttle.app.tar.zst";

  it("names the bundle the Electrobun extractor installs for each channel", () => {
    expect(expectedInstalledBundleName(METADATA)).toBe("Scuttle.app");
    expect(expectedInstalledBundleName({ ...METADATA, channel: "canary" })).toBe(
      "Scuttle-canary.app",
    );
  });

  it("accepts a feed whose manifest and checksum match the installer build", () => {
    const check = checkUpdateFeed(UPDATE, { hash: METADATA.hash }, METADATA, archive);
    expect(check.ok).toBe(true);
  });

  it("names every field where a stale feed disagrees with the installer", () => {
    const check = checkUpdateFeed(
      { ...UPDATE, hash: "old", artifact: { file: "other.tar.zst" } },
      {},
      METADATA,
      archive,
    );
    expect(check.ok).toBe(false);
    expect(check.detail).toBe(
      "hash is old, expected 3nbaj17hylwl1; checksum hash is missing, expected 3nbaj17hylwl1; artifact.file is other.tar.zst, expected stable-macos-arm64-Scuttle.app.tar.zst",
    );
  });
});

describe("payload checks", () => {
  const checksum = { tarSha256: "a".repeat(64), tarSize: 121_839_104 };

  it("matches the decompressed archive against the update feed checksum", () => {
    expect(checkPayloadChecksum(checksum, checksum).ok).toBe(true);
    expect(checkPayloadChecksum(checksum, { ...checksum, tarSize: 1 }).ok).toBe(false);
    expect(checkPayloadChecksum(checksum, { ...checksum, tarSha256: "b".repeat(64) }).ok).toBe(
      false,
    );
  });

  it("parses checksum.json and the installer metadata, rejecting incomplete files", () => {
    expect(parsePayloadChecksum({ hash: "x", ...checksum })).toEqual(checksum);
    expect(parsePayloadChecksum({ tarSha256: "a" })).toBeNull();
    expect(parseInstallerMetadata(METADATA)).toEqual(METADATA);
    expect(parseInstallerMetadata({ ...METADATA, channel: undefined })).toBeNull();
  });

  it("recognizes arm64 in lipo output", () => {
    expect(isArm64("arm64\n")).toBe(true);
    expect(isArm64("x86_64 arm64")).toBe(true);
    expect(isArm64("x86_64")).toBe(false);
    expect(isArm64("")).toBe(false);
  });
});

describe("electrobun.config.ts", () => {
  const saved = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in saved)) delete process.env[key];
    }
    Object.assign(process.env, saved);
  });

  it("signs ad hoc without notarizing, with the hardened runtime entitlements", async () => {
    Object.assign(process.env, {
      ELECTROBUN_DEVELOPER_ID: "-",
      ELECTROBUN_APPLEID: "dev@example.com",
      ELECTROBUN_APPLEIDPASS: "app-password",
      ELECTROBUN_TEAMID: "ABCDE12345",
    });
    const { default: config } = await import("../electrobun.config.ts");
    expect(config.build.mac.codesign).toBe(true);
    expect(config.build.mac.notarize).toBe(false);
    expect(missingEntitlements(config.build.mac.entitlements)).toEqual([]);
  });
});
