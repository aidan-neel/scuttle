export const REPO_URL = "https://github.com/aidan-neel/scuttle";
export const RELEASES_URL = `${REPO_URL}/releases/latest`;
export const SITE_ORIGIN = "https://scuttle.dev";

export const PLATFORMS = ["windows", "macos", "linux"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const DEFAULT_PLATFORM: Platform = "windows";

export interface PlatformHints {
  readonly userAgent: string;
  readonly uaPlatform?: string;
  readonly maxTouchPoints?: number;
}

const MOBILE = /Android|iPhone|iPad|iPod/i;

const fromClientHint = (uaPlatform: string): Platform | null => {
  const name = uaPlatform.toLowerCase();
  if (name === "windows") return "windows";
  if (name === "macos") return "macos";
  if (name === "linux" || name === "chrome os" || name === "chromeos") return "linux";
  return null;
};

export const detectPlatform = ({
  userAgent,
  uaPlatform,
  maxTouchPoints = 0,
}: PlatformHints): Platform => {
  if (MOBILE.test(userAgent)) return DEFAULT_PLATFORM;
  const hinted = uaPlatform ? fromClientHint(uaPlatform) : null;
  if (hinted) return hinted;
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return maxTouchPoints > 1 ? DEFAULT_PLATFORM : "macos";
  if (/CrOS|Linux|X11/i.test(userAgent)) return "linux";
  return DEFAULT_PLATFORM;
};

export const DOWNLOAD_LABELS: Readonly<Record<Platform, string>> = {
  linux: "Download for Linux",
  macos: "Download for macOS",
  windows: "Download for Windows",
};

export const INSTALL_TARGETS = ["windows", "unix"] as const;
export type InstallTarget = (typeof INSTALL_TARGETS)[number];

export interface InstallCommand {
  readonly label: string;
  readonly prompt: string;
  readonly command: string;
}

export const INSTALL_COMMANDS: Readonly<Record<InstallTarget, InstallCommand>> = {
  unix: {
    command: `curl -fsSL ${SITE_ORIGIN}/install.sh | sh`,
    label: "macOS · Linux",
    prompt: "$",
  },
  windows: {
    command: `irm ${SITE_ORIGIN}/install.ps1 | iex`,
    label: "Windows",
    prompt: ">",
  },
};

export const installTargetFor = (platform: Platform): InstallTarget =>
  platform === "windows" ? "windows" : "unix";
