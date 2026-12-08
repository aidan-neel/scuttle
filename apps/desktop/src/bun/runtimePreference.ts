import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { DesktopBackendMode, DesktopWslDistro } from "@scuttle/contracts";

const RUNTIME_PREF_FILENAME = "desktop-runtime.json";

export interface DesktopRuntimePreference {
  readonly mode: DesktopBackendMode;
  readonly wslDistro: string | null;
}

export const readRuntimePreference = (userDataDir: string): DesktopRuntimePreference | null => {
  const filePath = NodePath.join(userDataDir, RUNTIME_PREF_FILENAME);
  if (!NodeFS.existsSync(filePath)) return null;
  try {
    const parsed: unknown = JSON.parse(NodeFS.readFileSync(filePath, "utf8"));
    if (typeof parsed !== "object" || parsed === null || !("mode" in parsed)) return null;
    if (parsed.mode !== "local" && parsed.mode !== "wsl") return null;
    const rawDistro = "wslDistro" in parsed ? parsed.wslDistro : null;
    const wslDistro = typeof rawDistro === "string" && rawDistro.trim() ? rawDistro.trim() : null;
    return { mode: parsed.mode, wslDistro };
  } catch {
    return null;
  }
};

export const writeRuntimePreference = (
  userDataDir: string,
  preference: DesktopRuntimePreference,
): void => {
  NodeFS.mkdirSync(userDataDir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(userDataDir, RUNTIME_PREF_FILENAME),
    JSON.stringify({ mode: preference.mode, wslDistro: preference.wslDistro }, null, 2),
    "utf8",
  );
};

export const pickDefaultAvailableDistro = (
  distros: ReadonlyArray<DesktopWslDistro>,
): string | null => distros.find((d) => d.isDefault)?.name ?? distros[0]?.name ?? null;

export interface RuntimeModeInputs {
  readonly platform: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly savedPreference: DesktopRuntimePreference | null;
  readonly buildDefaultWslDistro?: string | null;
}

/** True when `resolveDesiredRuntimeMode` picks the local backend whatever WSL distros exist. */
export const startsLocalWithoutDistros = (input: RuntimeModeInputs): boolean => {
  if (input.platform !== "win32") return true;
  const envMode = input.env.SCUTTLE_RUNTIME_MODE?.trim().toLowerCase();
  if (envMode === "local") return true;
  if (envMode === "wsl") return false;
  if (input.savedPreference !== null) return input.savedPreference.mode === "local";

  return !input.buildDefaultWslDistro?.trim();
};

export const resolveDesiredRuntimeMode = (
  input: RuntimeModeInputs & { readonly availableDistros: ReadonlyArray<DesktopWslDistro> },
): DesktopRuntimePreference => {
  if (input.platform !== "win32") return { mode: "local", wslDistro: null };
  const defaultAvailable = pickDefaultAvailableDistro(input.availableDistros);
  const envMode = input.env.SCUTTLE_RUNTIME_MODE?.trim().toLowerCase();
  const envDistro = input.env.SCUTTLE_WSL_DISTRO?.trim() || null;
  const buildDistro = input.buildDefaultWslDistro?.trim() || null;
  const fallbackDistro = envDistro ?? input.savedPreference?.wslDistro ?? defaultAvailable;

  if (envMode === "local") return { mode: "local", wslDistro: fallbackDistro };
  if (envMode === "wsl") {
    return {
      mode: "wsl",
      wslDistro: envDistro ?? input.savedPreference?.wslDistro ?? buildDistro ?? defaultAvailable,
    };
  }
  if (input.savedPreference !== null)
    return { mode: input.savedPreference.mode, wslDistro: fallbackDistro };
  if (buildDistro !== null && input.availableDistros.some((d) => d.name === buildDistro)) {
    return { mode: "wsl", wslDistro: envDistro ?? buildDistro };
  }
  return { mode: "local", wslDistro: envDistro ?? defaultAvailable };
};
