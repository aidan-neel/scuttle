import { describe, expect, it } from "bun:test";
import type { DesktopWslDistro } from "@scuttle/contracts";
import {
  type DesktopRuntimePreference,
  resolveDesiredRuntimeMode,
  startsLocalWithoutDistros,
} from "../src/bun/runtimePreference.ts";

const UBUNTU: DesktopWslDistro = {
  name: "Ubuntu-24.04",
  isDefault: true,
  state: "Running",
  version: 2,
};
const DEBIAN: DesktopWslDistro = { name: "Debian", isDefault: false, state: "Stopped", version: 2 };

const PLATFORMS = ["win32", "linux", "darwin"];
const ENVS = [{}, { SCUTTLE_RUNTIME_MODE: "local" }, { SCUTTLE_RUNTIME_MODE: " WSL " }];
const SAVED: ReadonlyArray<DesktopRuntimePreference | null> = [
  null,
  { mode: "local", wslDistro: null },
  { mode: "local", wslDistro: "Debian" },
  { mode: "wsl", wslDistro: null },
  { mode: "wsl", wslDistro: "Debian" },
];
const BUILD_DISTROS = [undefined, null, "", "  ", "Ubuntu-24.04", "Missing"];
const DISTRO_LISTS: ReadonlyArray<ReadonlyArray<DesktopWslDistro>> = [
  [],
  [UBUNTU],
  [DEBIAN, UBUNTU],
];

describe("startsLocalWithoutDistros", () => {
  it("only skips the distro list when every possible list resolves to the local backend", () => {
    for (const platform of PLATFORMS)
      for (const env of ENVS)
        for (const savedPreference of SAVED)
          for (const buildDefaultWslDistro of BUILD_DISTROS) {
            const inputs = { platform, env, savedPreference, buildDefaultWslDistro };
            const buildDistro = { ...DEBIAN, name: buildDefaultWslDistro?.trim() ?? "" };
            const modes = [...DISTRO_LISTS, [buildDistro]].map(
              (availableDistros) => resolveDesiredRuntimeMode({ ...inputs, availableDistros }).mode,
            );
            const alwaysLocal = modes.every((mode) => mode === "local");

            expect({ inputs, startsLocal: startsLocalWithoutDistros(inputs) }).toEqual({
              inputs,
              startsLocal: alwaysLocal,
            });
          }
  });

  it("waits for the list when a build default distro could pick WSL on first launch", () => {
    expect(
      startsLocalWithoutDistros({
        platform: "win32",
        env: {},
        savedPreference: null,
        buildDefaultWslDistro: "Ubuntu-24.04",
      }),
    ).toBe(false);
    expect(startsLocalWithoutDistros({ platform: "win32", env: {}, savedPreference: null })).toBe(
      true,
    );
  });
});
