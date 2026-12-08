import { describe, expect, it } from "bun:test";
import { renderStagedElectrobunConfig } from "../../../scripts/desktop-bundle.ts";
import { DESKTOP_CHANNEL_META } from "../../../scripts/desktop-compile-args.ts";

const OPTIONS = { hasSkills: false, winIconRelPath: null };

describe("renderStagedElectrobunConfig", () => {
  it("points stable builds at the GitHub release feed", () => {
    expect(renderStagedElectrobunConfig(DESKTOP_CHANNEL_META.stable, OPTIONS)).toContain(
      'baseUrl: "https://github.com/aidan-neel/scuttle/releases/latest/download",',
    );
  });

  it("leaves the release feed unset on dev builds", () => {
    expect(renderStagedElectrobunConfig(DESKTOP_CHANNEL_META.dev, OPTIONS)).not.toContain(
      "baseUrl",
    );
  });
});
