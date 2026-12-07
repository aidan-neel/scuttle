export const AD_HOC_IDENTITY = "-";

export const REQUIRED_ENTITLEMENTS = [
  "com.apple.security.cs.allow-jit",
  "com.apple.security.cs.allow-unsigned-executable-memory",
  "com.apple.security.cs.disable-library-validation",
  "com.apple.security.device.audio-input",
] as const;

export interface MacCheck {
  readonly label: string;
  readonly ok: boolean;
  readonly detail: string;
}

export type MacSignature =
  | { readonly kind: "unsigned" }
  | { readonly kind: "ad-hoc" }
  | { readonly kind: "developer-id"; readonly authority: string; readonly teamId: string };

export interface CodesignDetails {
  readonly signature: MacSignature;
  readonly hardenedRuntime: boolean;
  readonly sealedResources: boolean;
}

export type VolumeEntry =
  | { readonly kind: "directory"; readonly name: string }
  | { readonly kind: "file"; readonly name: string }
  | { readonly kind: "symlink"; readonly name: string; readonly target: string };

export interface PayloadChecksum {
  readonly tarSha256: string;
  readonly tarSize: number;
}

// Electrobun signs only when ELECTROBUN_DEVELOPER_ID is set. Without a Developer ID the build
// falls back to an ad-hoc signature so every bundle carries a sealed signature.
export const macSigningEnv = (
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> => {
  if (platform !== "darwin") return {};
  const developerId = env.ELECTROBUN_DEVELOPER_ID?.trim() ?? "";
  return { ELECTROBUN_DEVELOPER_ID: developerId.length > 0 ? developerId : AD_HOC_IDENTITY };
};

const readField = (text: string, field: string): string | null => {
  const match = new RegExp(`^${field}=(.*)$`, "m").exec(text);
  return match?.[1]?.trim() ?? null;
};

export const parseCodesignDetails = (text: string): CodesignDetails => {
  const flags = /^CodeDirectory .*flags=0x[0-9a-f]+\(([^)]*)\)/m.exec(text)?.[1]?.split(",") ?? [];
  const authority = readField(text, "Authority");
  const teamId = readField(text, "TeamIdentifier");
  const sealedResources = /^Sealed Resources version=\d+/m.test(text);

  const signature: MacSignature =
    readField(text, "Signature") === "adhoc" || flags.includes("adhoc")
      ? { kind: "ad-hoc" }
      : authority?.startsWith("Developer ID Application") && teamId !== null
        ? { kind: "developer-id", authority, teamId }
        : { kind: "unsigned" };

  return { signature, hardenedRuntime: flags.includes("runtime"), sealedResources };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const missingEntitlements = (entitlements: unknown): ReadonlyArray<string> =>
  REQUIRED_ENTITLEMENTS.filter((key) => !isRecord(entitlements) || entitlements[key] !== true);

const readString = (record: unknown, key: string): string | null => {
  if (!isRecord(record)) return null;
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value : null;
};

export const readBundleExecutable = (infoPlist: unknown): string | null =>
  readString(infoPlist, "CFBundleExecutable");

export const checkInfoPlist = (
  role: string,
  infoPlist: unknown,
  expectedIdentifier: string,
): ReadonlyArray<MacCheck> => {
  const identifier = readString(infoPlist, "CFBundleIdentifier");
  const packageType = readString(infoPlist, "CFBundlePackageType");
  return [
    {
      label: `${role} Info.plist names its executable`,
      ok: readBundleExecutable(infoPlist) !== null,
      detail: readBundleExecutable(infoPlist) ?? "CFBundleExecutable is missing",
    },
    {
      label: `${role} Info.plist identifies the app`,
      ok: identifier === expectedIdentifier && packageType === "APPL",
      detail: `CFBundleIdentifier=${identifier ?? "missing"}, CFBundlePackageType=${packageType ?? "missing"}`,
    },
  ];
};

export const checkMicrophoneUsage = (infoPlist: unknown): MacCheck => {
  const description = readString(infoPlist, "NSMicrophoneUsageDescription");
  return {
    label: "app Info.plist explains microphone use",
    ok: description !== null,
    detail: description ?? "NSMicrophoneUsageDescription is missing, so dictation is denied",
  };
};

export const checkSignature = (
  role: string,
  details: CodesignDetails,
  requireDeveloperId: boolean,
): ReadonlyArray<MacCheck> => {
  const { signature } = details;
  const signatureDetail =
    signature.kind === "developer-id"
      ? `${signature.authority} (${signature.teamId})`
      : signature.kind === "ad-hoc"
        ? "ad-hoc"
        : "not signed";
  return [
    {
      label: `${role} carries a sealed bundle signature`,
      ok: signature.kind !== "unsigned" && details.sealedResources,
      detail: details.sealedResources ? signatureDetail : "no sealed resources",
    },
    {
      label: `${role} is signed with ${requireDeveloperId ? "a Developer ID" : "a Developer ID or ad hoc"}`,
      ok: requireDeveloperId ? signature.kind === "developer-id" : signature.kind !== "unsigned",
      detail: signatureDetail,
    },
    {
      label: `${role} uses the hardened runtime`,
      ok: details.hardenedRuntime,
      detail: details.hardenedRuntime ? "runtime flag set" : "runtime flag missing",
    },
  ];
};

export const checkVolumeEntries = (
  entries: ReadonlyArray<VolumeEntry>,
): ReadonlyArray<MacCheck> => {
  const apps = entries.filter((entry) => entry.kind === "directory" && entry.name.endsWith(".app"));
  const applications = entries.find((entry) => entry.name === "Applications");
  return [
    {
      label: "disk image holds exactly one app",
      ok: apps.length === 1,
      detail: apps.map((entry) => entry.name).join(", ") || "no .app bundle",
    },
    {
      label: "disk image links Applications for drag-to-install",
      ok: applications?.kind === "symlink" && applications.target === "/Applications",
      detail:
        applications?.kind === "symlink"
          ? `Applications -> ${applications.target}`
          : "no Applications symlink",
    },
  ];
};

export const checkPayloadChecksum = (
  expected: PayloadChecksum,
  actual: PayloadChecksum,
): MacCheck => ({
  label: "embedded app archive matches the update feed checksum",
  ok: expected.tarSha256 === actual.tarSha256 && expected.tarSize === actual.tarSize,
  detail: `expected ${expected.tarSha256} (${expected.tarSize} bytes), got ${actual.tarSha256} (${actual.tarSize} bytes)`,
});

export const parsePayloadChecksum = (raw: unknown): PayloadChecksum | null => {
  if (!isRecord(raw)) return null;
  const { tarSha256, tarSize } = raw;
  if (typeof tarSha256 !== "string" || typeof tarSize !== "number") return null;
  return { tarSha256, tarSize };
};

export interface InstallerMetadata {
  readonly identifier: string;
  readonly name: string;
  readonly channel: string;
  readonly hash: string;
}

export const parseInstallerMetadata = (raw: unknown): InstallerMetadata | null => {
  const identifier = readString(raw, "identifier");
  const name = readString(raw, "name");
  const channel = readString(raw, "channel");
  const hash = readString(raw, "hash");
  if (identifier === null || name === null || channel === null || hash === null) return null;
  return { identifier, name, channel, hash };
};

// The Electrobun extractor looks for exactly this bundle at the root of the archive.
export const expectedInstalledBundleName = (metadata: InstallerMetadata): string =>
  metadata.channel === "stable"
    ? `${metadata.name}.app`
    : `${metadata.name}-${metadata.channel}.app`;

export const checkUpdateFeed = (
  update: unknown,
  checksum: unknown,
  metadata: InstallerMetadata,
  archiveFileName: string,
): MacCheck => {
  const artifact = isRecord(update) ? update.artifact : null;
  const fields: ReadonlyArray<readonly [string, string | null, string]> = [
    ["identifier", readString(update, "identifier"), metadata.identifier],
    ["channel", readString(update, "channel"), metadata.channel],
    ["hash", readString(update, "hash"), metadata.hash],
    ["checksum hash", readString(checksum, "hash"), metadata.hash],
    ["artifact.file", readString(artifact, "file"), archiveFileName],
  ];
  const mismatches = fields
    .filter(([, actual, expected]) => actual !== expected)
    .map(([key, actual, expected]) => `${key} is ${actual ?? "missing"}, expected ${expected}`);
  return {
    label: "update feed points at this build's archive",
    ok: mismatches.length === 0,
    detail: mismatches.join("; ") || `${metadata.channel} ${metadata.hash} -> ${archiveFileName}`,
  };
};

export const isArm64 = (lipoArchs: string): boolean =>
  lipoArchs.trim().split(/\s+/).includes("arm64");
