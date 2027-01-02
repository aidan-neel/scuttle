import { NIGHTLY_TAG, parseNightlyVersion, parseReleaseTag } from "./version.ts";

export const DEFAULT_REPO = "aidan-neel/scuttle";

// The updater looks up `<os>-<arch>-<installer>` before `<os>-<arch>`, so a .deb install needs its
// own target or it downloads the AppImage and rejects it.
export const UPDATER_ASSETS = {
  "windows-x86_64": [{ targets: ["windows-x86_64"], pattern: /^Scuttle_.+_x64-setup\.exe$/ }],
  "darwin-aarch64": [
    { targets: ["darwin-aarch64"], pattern: /^Scuttle(?:_.+_aarch64)?\.app\.tar\.gz$/ },
  ],
  "linux-x86_64": [
    {
      targets: ["linux-x86_64", "linux-x86_64-appimage"],
      pattern: /^Scuttle_.+_amd64\.AppImage$/,
    },
    { targets: ["linux-x86_64-deb"], pattern: /^Scuttle_.+_amd64\.deb$/ },
  ],
} as const;

export type UpdaterPlatform = keyof typeof UPDATER_ASSETS;
export type UpdaterTarget = (typeof UPDATER_ASSETS)[UpdaterPlatform][number]["targets"][number];

export const UPDATER_PLATFORMS = Object.keys(UPDATER_ASSETS) as readonly UpdaterPlatform[];

const targetsOf = (platform: UpdaterPlatform): readonly UpdaterTarget[] =>
  UPDATER_ASSETS[platform].flatMap((asset): readonly UpdaterTarget[] => asset.targets);

const UPDATER_TARGETS = UPDATER_PLATFORMS.flatMap(targetsOf);
const TARGET_PATTERNS = new Map<string, RegExp>(
  Object.values(UPDATER_ASSETS)
    .flat()
    .flatMap(({ targets, pattern }) => targets.map((target) => [target, pattern] as const)),
);

export interface UpdaterEntry {
  readonly signature: string;
  readonly url: string;
}

export type UpdaterEntries = Readonly<Partial<Record<UpdaterTarget, UpdaterEntry>>>;

export interface UpdaterFragment {
  readonly platform: UpdaterPlatform;
  readonly targets: UpdaterEntries;
}

export interface UpdaterManifest {
  readonly version: string;
  readonly notes: string;
  readonly pub_date: string;
  readonly platforms: UpdaterEntries;
}

export const isUpdaterPlatform = (value: string): value is UpdaterPlatform =>
  UPDATER_PLATFORMS.some((platform) => platform === value);

const isUpdaterTarget = (value: string): value is UpdaterTarget =>
  UPDATER_TARGETS.some((target) => target === value);

export const fragmentFileName = (platform: UpdaterPlatform): string => `updater-${platform}.json`;

export const releaseAssetUrl = (repo: string, tag: string, asset: string): string =>
  `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(asset)}`;

const signedEntry = (
  pattern: RegExp,
  options: {
    readonly platform: UpdaterPlatform;
    readonly assets: readonly string[];
    readonly readSignature: (asset: string) => string | null;
    readonly repo: string;
    readonly tag: string;
  },
): UpdaterEntry => {
  const matches = options.assets.filter((name) => pattern.test(name));
  if (matches.length !== 1) {
    throw new Error(
      `Expected one ${options.platform} updater asset matching ${pattern}, found ${matches.length}: ${options.assets.join(", ") || "nothing"}.`,
    );
  }
  const asset = matches[0]!;
  const signature = options.readSignature(asset)?.trim() ?? "";
  if (signature === "") {
    throw new Error(
      `${asset}.sig is missing or empty. Build with --updater-artifacts and TAURI_SIGNING_PRIVATE_KEY.`,
    );
  }
  return { signature, url: releaseAssetUrl(options.repo, options.tag, asset) };
};

export const buildUpdaterFragment = (
  options: Parameters<typeof signedEntry>[1],
): UpdaterFragment => {
  if (options.tag !== NIGHTLY_TAG) parseReleaseTag(options.tag);
  const targets = UPDATER_ASSETS[options.platform].flatMap(({ targets: names, pattern }) => {
    const entry = signedEntry(pattern, options);
    return names.map((name) => [name, entry] as const);
  });
  return { platform: options.platform, targets: Object.fromEntries(targets) };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseEntry = (value: unknown, where: string): UpdaterEntry => {
  if (!isRecord(value)) throw new Error(`${where} must be an object.`);
  const { signature, url } = value;
  if (typeof signature !== "string" || signature.trim() === "") {
    throw new Error(`${where}.signature must be a non-empty string.`);
  }
  if (typeof url !== "string" || !url.startsWith("https://")) {
    throw new Error(`${where}.url must be an https URL.`);
  }
  return { signature, url };
};

const parseEntries = (raw: Record<string, unknown>, where: string): UpdaterEntries =>
  Object.fromEntries(
    Object.entries(raw).map(([target, entry]) => {
      if (!isUpdaterTarget(target)) throw new Error(`${where} names unknown ${target}.`);
      return [target, parseEntry(entry, `${where}.${target}`)];
    }),
  );

export const parseUpdaterFragment = (raw: unknown): UpdaterFragment => {
  if (!isRecord(raw) || typeof raw.platform !== "string" || !isUpdaterPlatform(raw.platform)) {
    throw new Error(`An updater fragment needs a platform of ${UPDATER_PLATFORMS.join(", ")}.`);
  }
  const where = `fragment ${raw.platform}`;
  if (!isRecord(raw.targets)) throw new Error(`${where}.targets must be an object.`);

  const targets = parseEntries(raw.targets, `${where}.targets`);
  const missing = targetsOf(raw.platform).filter((target) => targets[target] === undefined);
  if (missing.length > 0) throw new Error(`${where} is missing ${missing.join(", ")}.`);
  return { platform: raw.platform, targets };
};

export const parseUpdaterManifest = (raw: unknown): UpdaterManifest => {
  if (!isRecord(raw) || !isRecord(raw.platforms)) {
    throw new Error("latest.json must be an object with a platforms object.");
  }
  const { version, notes, pub_date: pubDate } = raw;
  if (typeof version !== "string" || typeof notes !== "string" || typeof pubDate !== "string") {
    throw new Error("latest.json needs string version, notes, and pub_date fields.");
  }
  const platforms = parseEntries(raw.platforms, "latest.json platforms");
  return { version, notes, pub_date: pubDate, platforms };
};

const manifestVersion = (tag: string, nightlyVersion: string | undefined): string => {
  if (tag !== NIGHTLY_TAG) {
    if (nightlyVersion !== undefined) {
      throw new Error(`Only the ${NIGHTLY_TAG} tag takes a separate version, not ${tag}.`);
    }
    return parseReleaseTag(tag);
  }
  if (nightlyVersion === undefined) throw new Error(`The ${NIGHTLY_TAG} tag needs a version.`);
  return parseNightlyVersion(nightlyVersion);
};

export const mergeUpdaterManifest = (options: {
  readonly tag: string;
  readonly repo?: string;
  /** The stamped version of a nightly build, whose tag does not name one. */
  readonly nightlyVersion?: string | undefined;
  readonly pubDate: Date;
  readonly fragments: readonly UpdaterFragment[];
  readonly base?: UpdaterManifest | undefined;
  readonly requireAll: boolean;
}): UpdaterManifest => {
  const version = manifestVersion(options.tag, options.nightlyVersion);
  const kept = options.base?.version === version ? options.base.platforms : {};
  const platforms: UpdaterEntries = Object.assign(
    {},
    kept,
    ...options.fragments.map((fragment) => fragment.targets),
  );

  const prefix = releaseAssetUrl(options.repo ?? DEFAULT_REPO, options.tag, "");
  const foreign = Object.entries(platforms).filter(([target, entry]) => {
    if (!entry.url.startsWith(prefix)) return true;
    const asset = entry.url.slice(prefix.length);
    if (!/^[\w.-]+$/.test(asset) || !TARGET_PATTERNS.get(target)?.test(asset)) return true;
    return options.tag === NIGHTLY_TAG && !asset.startsWith(`Scuttle_${version}_`);
  });
  if (foreign.length > 0) {
    throw new Error(
      `These platforms point outside ${options.tag === NIGHTLY_TAG ? version : options.tag}: ${foreign.map(([name]) => name).join(", ")}.`,
    );
  }
  const missing = UPDATER_TARGETS.filter((target) => platforms[target] === undefined);
  if (options.requireAll && missing.length > 0) {
    throw new Error(`latest.json for ${options.tag} is missing ${missing.join(", ")}.`);
  }

  return {
    version,
    notes: `Scuttle v${version}`,
    pub_date: options.pubDate.toISOString(),
    platforms: Object.fromEntries(
      UPDATER_TARGETS.flatMap((target) => {
        const entry = platforms[target];
        return entry === undefined ? [] : [[target, entry]];
      }),
    ),
  };
};
