import { omitUndefined } from "@scuttle/shared/object";
import { DEV_WEB_BUILD_ID, webBuildIdFromIndexHtml } from "@scuttle/shared/webBuildId";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ProviderKind, ProviderUpdateMethod } from "@scuttle/contracts";

interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: ReadonlyArray<string>;
}

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u;

const parseSemver = (raw: string | undefined): ParsedSemver | null => {
  if (!raw) return null;
  const match = SEMVER_RE.exec(raw.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
};

export const compareSemver = (
  left: string | undefined,
  right: string | undefined,
): number | null => {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) return null;
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const max = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < max; i += 1) {
    const ai = a.prerelease[i];
    const bi = b.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;
    const aNum = /^\d+$/u.test(ai) ? Number(ai) : null;
    const bNum = /^\d+$/u.test(bi) ? Number(bi) : null;
    if (aNum !== null && bNum !== null) return aNum < bNum ? -1 : 1;
    if (aNum !== null) return -1;
    if (bNum !== null) return 1;
    return ai < bi ? -1 : 1;
  }
  return 0;
};

export const computeWebBuildId = (webDistDir: string | undefined): string => {
  if (!webDistDir) return DEV_WEB_BUILD_ID;
  const indexPath = NodePath.join(webDistDir, "index.html");
  try {
    return webBuildIdFromIndexHtml(NodeFS.readFileSync(indexPath, "utf8"));
  } catch {
    return DEV_WEB_BUILD_ID;
  }
};

export interface GithubReleaseAsset {
  readonly name: string;
  readonly url: string;
}

export interface GithubReleaseInfo {
  readonly version: string;
  readonly tagName: string;
  readonly releaseUrl: string;
  readonly releaseNotes?: string;
  readonly publishedAt?: string;
  readonly webAssetUrl?: string;
  readonly assets?: ReadonlyArray<GithubReleaseAsset>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export const fetchLatestGithubRelease = async (
  repo: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 8_000,
): Promise<GithubReleaseInfo | null> => {
  const cleanRepo = repo.trim().replace(/^\/+|\/+$/gu, "");
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/u.test(cleanRepo)) return null;
  try {
    const response = await fetchFn(`https://api.github.com/repos/${cleanRepo}/releases/latest`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "scuttle-updater",
      },
    });
    if (!response.ok) return null;
    const json: unknown = await response.json();
    if (!isRecord(json)) return null;
    const tagName = typeof json["tag_name"] === "string" ? json["tag_name"].trim() : "";
    const htmlUrl = typeof json["html_url"] === "string" ? json["html_url"].trim() : "";
    if (!tagName || !htmlUrl) return null;
    const version = tagName.replace(/^v/u, "");
    const rawBody = typeof json["body"] === "string" ? json["body"].trim() : "";
    const publishedAt = typeof json["published_at"] === "string" ? json["published_at"] : undefined;
    let webAssetUrl: string | undefined;
    const assets: Array<GithubReleaseAsset> = [];
    if (Array.isArray(json["assets"])) {
      for (const item of json["assets"]) {
        if (!isRecord(item)) continue;
        const rawName = typeof item["name"] === "string" ? item["name"].trim() : "";
        const name = rawName.toLowerCase();
        const dl =
          typeof item["browser_download_url"] === "string" ? item["browser_download_url"] : "";
        if (!rawName || !dl.startsWith("https://")) continue;
        assets.push({ name: rawName, url: dl });
        if (
          webAssetUrl === undefined &&
          name.includes("web") &&
          (name.endsWith(".tar.gz") || name.endsWith(".tgz") || name.endsWith(".zip"))
        ) {
          webAssetUrl = dl;
        }
      }
    }
    return {
      version,
      tagName,
      releaseUrl: htmlUrl,
      ...(rawBody.length > 0 ? { releaseNotes: rawBody.slice(0, 1200) } : {}),
      ...(assets.length > 0 ? { assets } : {}),
      ...omitUndefined({
        publishedAt: publishedAt || undefined,
        webAssetUrl: webAssetUrl || undefined,
      }),
    };
  } catch {
    return null;
  }
};

export const fetchProviderVersion = async (
  url: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 6_000,
): Promise<string | undefined> => {
  try {
    const response = await fetchFn(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return undefined;
    const json: unknown = await response.json();
    if (!isRecord(json)) return undefined;
    const nested = isRecord(json["info"]) ? json["info"]["version"] : undefined;
    const version = typeof json["version"] === "string" ? json["version"] : nested;
    if (typeof version !== "string") return undefined;
    return version.trim() || undefined;
  } catch {
    return undefined;
  }
};

export interface BuiltInProviderUpdatePlan {
  readonly npmPackage?: string;
  readonly versionUrl?: string;
  readonly method: ProviderUpdateMethod;
  readonly canSelfUpdate: boolean;
  readonly command?: readonly [string, ...string[]];
  readonly displayCommand: string;
  readonly releaseUrl?: string;
}

const detectJsPackageManager = (
  resolvedPath: string | undefined,
): "bun" | "pnpm" | "npm" | null => {
  if (!resolvedPath) return null;
  const normalized = resolvedPath.replaceAll("\\", "/").toLowerCase();
  if (normalized.includes("/.bun/")) return "bun";
  if (normalized.includes("/pnpm/") || normalized.includes("/.pnpm")) return "pnpm";
  if (normalized.includes("/node_modules/") || normalized.includes("/npm/")) return "npm";
  try {
    const real = NodeFS.realpathSync(resolvedPath).replaceAll("\\", "/").toLowerCase();
    if (real.includes("/.bun/")) return "bun";
    if (real.includes("/pnpm/") || real.includes("/.pnpm")) return "pnpm";
    if (real.includes("/node_modules/")) return "npm";
  } catch {
    // Ignore realpath failures for test stubs or missing binaries.
  }
  return null;
};

const packageManagerCommand = (
  pm: "bun" | "pnpm" | "npm",
  pkg: string,
): { readonly cmd: readonly [string, ...string[]]; readonly display: string } => {
  if (pm === "bun") {
    return { cmd: ["bun", "add", "-g", `${pkg}@latest`], display: `bun add -g ${pkg}@latest` };
  }
  if (pm === "pnpm") {
    return { cmd: ["pnpm", "add", "-g", `${pkg}@latest`], display: `pnpm add -g ${pkg}@latest` };
  }
  return {
    cmd: ["npm", "install", "-g", `${pkg}@latest`],
    display: `npm install -g ${pkg}@latest`,
  };
};

export const detectBuiltInUpdatePlan = (
  kind: ProviderKind,
  resolvedPath: string | undefined,
): BuiltInProviderUpdatePlan => {
  const pm = detectJsPackageManager(resolvedPath);
  const exe = resolvedPath ?? kind;

  switch (kind) {
    case "claude": {
      const npmPackage = "@anthropic-ai/claude-code";
      if (pm !== null) {
        const { cmd, display } = packageManagerCommand(pm, npmPackage);
        return {
          npmPackage,
          method: pm,
          canSelfUpdate: true,
          command: cmd,
          displayCommand: display,
        };
      }
      return {
        npmPackage,
        method: "cli-self-update",
        canSelfUpdate: resolvedPath !== undefined,
        ...(resolvedPath ? { command: [exe, "update"] as const } : {}),
        displayCommand: "claude update",
      };
    }
    case "codex": {
      const npmPackage = "@openai/codex";
      if (pm !== null) {
        const { cmd, display } = packageManagerCommand(pm, npmPackage);
        return {
          npmPackage,
          method: pm,
          canSelfUpdate: true,
          command: cmd,
          displayCommand: display,
        };
      }
      return {
        npmPackage,
        method: "cli-self-update",
        canSelfUpdate: resolvedPath !== undefined,
        ...(resolvedPath ? { command: [exe, "update"] as const } : {}),
        displayCommand: "codex update",
      };
    }
    case "copilot": {
      const npmPackage = "@github/copilot";
      if (pm !== null) {
        const { cmd, display } = packageManagerCommand(pm, npmPackage);
        return {
          npmPackage,
          method: pm,
          canSelfUpdate: true,
          command: cmd,
          displayCommand: display,
        };
      }
      return {
        npmPackage,
        method: "cli-self-update",
        canSelfUpdate: resolvedPath !== undefined,
        ...(resolvedPath ? { command: [exe, "update"] as const } : {}),
        displayCommand: "copilot update",
      };
    }
    case "opencode": {
      const npmPackage = "opencode-ai";
      if (pm !== null) {
        const { cmd, display } = packageManagerCommand(pm, npmPackage);
        return {
          npmPackage,
          method: pm,
          canSelfUpdate: true,
          command: cmd,
          displayCommand: display,
        };
      }
      return {
        npmPackage,
        method: "cli-self-update",
        canSelfUpdate: resolvedPath !== undefined,
        ...(resolvedPath ? { command: [exe, "upgrade"] as const } : {}),
        displayCommand: "opencode upgrade",
      };
    }
    case "cursor":
      return {
        method: "cli-self-update",
        canSelfUpdate: resolvedPath !== undefined,
        ...(resolvedPath ? { command: [exe, "update"] as const } : {}),
        displayCommand: "grok update",
      };
    case "devin":
      return {
        versionUrl: "https://static.devin.ai/cli/current/manifest.json",
        method: "cli-self-update",
        canSelfUpdate: resolvedPath !== undefined,
        ...(resolvedPath ? { command: [exe, "update"] as const } : {}),
        displayCommand: "devin update",
      };
    case "mistral-vibe":
      return {
        versionUrl: "https://pypi.org/pypi/mistral-vibe/json",
        method: "uv",
        canSelfUpdate: resolvedPath !== undefined,
        ...(resolvedPath ? { command: ["uv", "tool", "upgrade", "mistral-vibe"] as const } : {}),
        displayCommand: "uv tool upgrade mistral-vibe",
      };
    case "fx":
      return {
        method: "manual",
        canSelfUpdate: false,
        displayCommand: "fx upgrade",
        releaseUrl: "https://fx.sh/docs/getting-started/installation",
      };
    case "muse":
      return {
        method: "manual",
        canSelfUpdate: false,
        displayCommand: "Muse Code updates itself when it starts",
      };
    case "antigravity":
      return {
        method: "manual",
        canSelfUpdate: false,
        displayCommand: "Update Antigravity CLI (agy) via your installer",
        releaseUrl: "https://antigravity.google",
      };
  }
};

export interface CommandResult {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type CommandRunner = (
  cmd: readonly [string, ...string[]],
  options?: { readonly cwd?: string; readonly timeoutMs?: number },
) => Promise<CommandResult>;

export const runCommandWithOutput: CommandRunner = async (cmd, options) => {
  const timeoutMs = options?.timeoutMs ?? 120_000;
  try {
    const proc = Bun.spawn([...cmd], {
      ...omitUndefined({ cwd: options?.cwd }),
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Ignore kill failures.
      }
    }, timeoutMs);
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    clearTimeout(timer);
    return {
      ok: exitCode === 0,
      exitCode,
      stdout: stdout.trim(),
      stderr: stderr.trim(),
    };
  } catch (error) {
    return {
      ok: false,
      exitCode: -1,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
    };
  }
};

interface LocalGitStatus {
  readonly isGitRepo: boolean;
  readonly clean: boolean;
  readonly behindCount: number;
  readonly branch?: string;
}

export const inspectLocalGitCheckout = async (
  repoRoot: string,
  runner: CommandRunner = runCommandWithOutput,
  fetchRemote = false,
): Promise<LocalGitStatus> => {
  if (!NodeFS.existsSync(NodePath.join(repoRoot, ".git"))) {
    return { isGitRepo: false, clean: false, behindCount: 0 };
  }
  const branchRes = await runner(["git", "rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: repoRoot,
    timeoutMs: 5_000,
  });
  if (!branchRes.ok) return { isGitRepo: false, clean: false, behindCount: 0 };
  if (fetchRemote) {
    await runner(["git", "fetch", "--quiet"], { cwd: repoRoot, timeoutMs: 15_000 });
  }
  const [statusRes, behindRes] = await Promise.all([
    runner(["git", "status", "--porcelain"], { cwd: repoRoot, timeoutMs: 5_000 }),
    runner(["git", "rev-list", "--count", "HEAD..@{u}"], { cwd: repoRoot, timeoutMs: 5_000 }),
  ]);
  const behindCount = behindRes.ok ? Number.parseInt(behindRes.stdout, 10) : 0;
  return {
    isGitRepo: true,
    clean: statusRes.ok && statusRes.stdout.length === 0,
    behindCount: Number.isFinite(behindCount) && behindCount > 0 ? behindCount : 0,
    ...(branchRes.stdout ? { branch: branchRes.stdout } : {}),
  };
};
