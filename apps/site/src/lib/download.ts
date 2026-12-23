import { version } from "../../package.json";

export const REPO_URL = "https://github.com/aidan-neel/scuttle";
export const RELEASES_URL = `${REPO_URL}/releases/latest`;
export const VERSION = `v${version}`;
const SITE_ORIGIN = "https://usescuttle.com";

export const PLATFORMS = ["windows", "macos", "linux"] as const;
export type Platform = (typeof PLATFORMS)[number];

const DEFAULT_PLATFORM: Platform = "windows";

interface PlatformHints {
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

export const INSTALLERS = {
  linux: { label: "Linux", hardware: "x64", asset: "amd64.AppImage" },
  macos: { label: "macOS", hardware: "Apple silicon", asset: "aarch64.dmg" },
  windows: { label: "Windows", hardware: "x64", asset: "x64-setup.exe" },
};

export const downloadUrl = (platform: Platform) =>
  `${REPO_URL}/releases/download/${VERSION}/Scuttle_${version}_${INSTALLERS[platform].asset}`;

export const INSTALL_TARGETS = ["windows", "unix"] as const;
export type InstallTarget = (typeof INSTALL_TARGETS)[number];

export interface InstallCommand {
  readonly shell: string;
  readonly command: string;
}

export const INSTALL_COMMANDS: Readonly<Record<InstallTarget, InstallCommand>> = {
  unix: {
    command: `curl -fsSL ${SITE_ORIGIN}/install.sh | sh`,
    shell: "a terminal",
  },
  windows: {
    command: `irm ${SITE_ORIGIN}/install.ps1 | iex`,
    shell: "PowerShell",
  },
};

export const installTargetFor = (platform: Platform): InstallTarget =>
  platform === "windows" ? "windows" : "unix";
