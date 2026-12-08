import { describe, expect, test } from "bun:test";
import type { DesktopRuntimeState } from "@scuttle/contracts";
import {
  initialDistro,
  shouldAskForEnvironment,
} from "@/components/shell/WindowsEnvironmentPrompt.tsx";

const distro = (name: string, isDefault = false) => ({
  name,
  isDefault,
  state: "Running",
  version: 2,
});

const firstRun: DesktopRuntimeState = {
  mode: "local",
  activeMode: "local",
  preferredWslDistro: "Ubuntu",
  activeWslDistro: null,
  availableDistros: [distro("Debian"), distro("Ubuntu", true)],
  wslAvailable: true,
  switching: false,
  error: null,
  preferenceChosen: false,
};

describe("shouldAskForEnvironment", () => {
  test("asks on Windows with WSL when no choice is saved", () => {
    expect(shouldAskForEnvironment("win32", firstRun)).toBe(true);
  });

  test("stays hidden on Windows without WSL", () => {
    const noWsl = { ...firstRun, wslAvailable: false, availableDistros: [] };

    expect(shouldAskForEnvironment("win32", noWsl)).toBe(false);
  });

  test("stays hidden on macOS and Linux", () => {
    expect(shouldAskForEnvironment("darwin", firstRun)).toBe(false);
    expect(shouldAskForEnvironment("linux", firstRun)).toBe(false);
  });

  test("stays hidden once a choice is saved or forced by SCUTTLE_RUNTIME_MODE", () => {
    expect(shouldAskForEnvironment("win32", { ...firstRun, preferenceChosen: true })).toBe(false);
  });

  test("stays hidden on the web, where there is no desktop bridge or runtime state", () => {
    expect(shouldAskForEnvironment(null, firstRun)).toBe(false);
    expect(shouldAskForEnvironment("win32", null)).toBe(false);
  });
});

describe("initialDistro", () => {
  test("starts on the preferred distro when it is still installed", () => {
    expect(initialDistro({ ...firstRun, preferredWslDistro: "Debian" })).toBe("Debian");
  });

  test("falls back to the WSL default distro, then the first one", () => {
    expect(initialDistro({ ...firstRun, preferredWslDistro: "Arch" })).toBe("Ubuntu");
    expect(
      initialDistro({
        ...firstRun,
        preferredWslDistro: null,
        availableDistros: [distro("Debian"), distro("Alpine")],
      }),
    ).toBe("Debian");
  });

  test("has no distro when WSL has none", () => {
    expect(initialDistro({ ...firstRun, availableDistros: [] })).toBeNull();
  });
});
