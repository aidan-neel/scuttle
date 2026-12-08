import { parseReleaseTag } from "./version.ts";

export const DEFAULT_REPO = "aidan-neel/scuttle";

export const UPDATER_ASSETS = {
  "windows-x86_64": /^Scuttle_.+_x64-setup\.exe$/,
  "darwin-aarch64": /^Scuttle\.app\.tar\.gz$/,
  "linux-x86_64": /^Scuttle_.+_amd64\.AppImage$/,
} as const;

export type UpdaterPlatform = keyof typeof UPDATER_ASSETS;

export const UPDATER_PLATFORMS = Object.keys(UPDATER_ASSETS) as readonly UpdaterPlatform[];

export interface UpdaterEntry {
  readonly signature: string;
  readonly url: string;
}

export interface UpdaterFragment extends UpdaterEntry {
  readonly platform: UpdaterPlatform;
}

export interface UpdaterManifest {
  readonly version: string;
  readonly notes: string;
  readonly pub_date: string;
  readonly platforms: Readonly<Partial<Record<UpdaterPlatform, UpdaterEntry>>>;
}

export const isUpdaterPlatform = (value: string): value is UpdaterPlatform =>
  UPDATER_PLATFORMS.some((platform) => platform === value);

export const fragmentFileName = (platform: UpdaterPlatform): string => `updater-${platform}.json`;

export const releaseAssetUrl = (repo: string, tag: string, asset: string): string =>
  `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(asset)}`;

export const buildUpdaterFragment = (options: {
  readonly platform: UpdaterPlatform;
  readonly assets: readonly string[];
  readonly readSignature: (asset: string) => string | null;
  readonly repo: string;
  readonly tag: string;
}): UpdaterFragment => {
  parseReleaseTag(options.tag);
  const pattern = UPDATER_ASSETS[options.platform];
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
  return {
    platform: options.platform,
    signature,
    url: releaseAssetUrl(options.repo, options.tag, asset),
  };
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

export const parseUpdaterFragment = (raw: unknown): UpdaterFragment => {
  if (!isRecord(raw) || typeof raw.platform !== "string" || !isUpdaterPlatform(raw.platform)) {
    throw new Error(`An updater fragment needs a platform of ${UPDATER_PLATFORMS.join(", ")}.`);
  }
  return { platform: raw.platform, ...parseEntry(raw, `fragment ${raw.platform}`) };
};

export const parseUpdaterManifest = (raw: unknown): UpdaterManifest => {
  if (!isRecord(raw) || !isRecord(raw.platforms)) {
    throw new Error("latest.json must be an object with a platforms object.");
  }
  const { version, notes, pub_date: pubDate } = raw;
  if (typeof version !== "string" || typeof notes !== "string" || typeof pubDate !== "string") {
    throw new Error("latest.json needs string version, notes, and pub_date fields.");
  }
  const platforms: Partial<Record<UpdaterPlatform, UpdaterEntry>> = {};
  for (const [platform, entry] of Object.entries(raw.platforms)) {
    if (!isUpdaterPlatform(platform)) throw new Error(`latest.json names unknown ${platform}.`);
    platforms[platform] = parseEntry(entry, `platforms.${platform}`);
  }
  return { version, notes, pub_date: pubDate, platforms };
};

export const mergeUpdaterManifest = (options: {
  readonly tag: string;
  readonly pubDate: Date;
  readonly fragments: readonly UpdaterFragment[];
  readonly base?: UpdaterManifest | undefined;
  readonly requireAll: boolean;
}): UpdaterManifest => {
  const version = parseReleaseTag(options.tag);
  const kept = options.base?.version === version ? options.base.platforms : {};
  const platforms: Partial<Record<UpdaterPlatform, UpdaterEntry>> = { ...kept };
  for (const { platform, signature, url } of options.fragments) {
    platforms[platform] = { signature, url };
  }

  const foreign = Object.entries(platforms).filter(
    ([, entry]) => !entry.url.includes(`/releases/download/${options.tag}/`),
  );
  if (foreign.length > 0) {
    throw new Error(
      `These platforms point outside ${options.tag}: ${foreign.map(([name]) => name).join(", ")}.`,
    );
  }
  const missing = UPDATER_PLATFORMS.filter((platform) => platforms[platform] === undefined);
  if (options.requireAll && missing.length > 0) {
    throw new Error(`latest.json for ${options.tag} is missing ${missing.join(", ")}.`);
  }

  return {
    version,
    notes: `Scuttle v${version}`,
    pub_date: options.pubDate.toISOString(),
    platforms: Object.fromEntries(
      UPDATER_PLATFORMS.flatMap((platform) => {
        const entry = platforms[platform];
        return entry === undefined ? [] : [[platform, entry]];
      }),
    ),
  };
};
