import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { computeWebBuildId, type CommandRunner } from "../../src/services/updateHelpers.ts";
import { buildWebUpdateStatus } from "../../src/services/webUpdateHelpers.ts";
import { removeDir } from "../support/removeDir.ts";

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) removeDir(dir);
});

const writeWebDist = (html: string): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-web-build-id-"));
  tmpDirs.push(dir);
  NodeFS.writeFileSync(NodePath.join(dir, "index.html"), html);

  return dir;
};

const indexHtml = (buildId: string) =>
  `<!doctype html><html><head><meta name="scuttle-web-build-id" content="${buildId}"></head><body></body></html>`;

const noCommands: CommandRunner = async () => ({ ok: false, exitCode: 1, stdout: "", stderr: "" });

const webStatus = (webDistDir: string, clientBuildId: string) =>
  buildWebUpdateStatus({
    currentVersion: "0.2.0",
    activeWebDistDir: webDistDir,
    repoRoot: webDistDir,
    release: null,
    clientBuildId,
    refresh: false,
    checkedAt: "2026-12-04T00:00:00.000Z",
    runner: noCommands,
  });

describe("computeWebBuildId", () => {
  it("reads the build id the web build embeds in index.html", () => {
    expect(computeWebBuildId(writeWebDist(indexHtml("0123456789ab")))).toBe("0123456789ab");
  });

  it("hashes index.html when it carries no build id meta", () => {
    expect(computeWebBuildId(writeWebDist("<html>legacy</html>"))).toMatch(/^[0-9a-f]{12}$/u);
  });

  it("reports dev when there is no web dist directory or index.html", () => {
    expect(computeWebBuildId(undefined)).toBe("dev");
    expect(computeWebBuildId(NodePath.join(NodeOS.tmpdir(), "scuttle-missing-web-dist"))).toBe(
      "dev",
    );
  });
});

describe("buildWebUpdateStatus", () => {
  it("reports up-to-date when the client loaded the index.html the server serves", async () => {
    const status = await webStatus(writeWebDist(indexHtml("0123456789ab")), "0123456789ab");

    expect(status.status).toBe("up-to-date");
    expect(status.currentBuildId).toBe("0123456789ab");
  });

  it("reports reload-required after index.html changes on disk", async () => {
    const webDistDir = writeWebDist(indexHtml("0123456789ab"));
    NodeFS.writeFileSync(NodePath.join(webDistDir, "index.html"), indexHtml("ba9876543210"));
    const status = await webStatus(webDistDir, "0123456789ab");

    expect(status.status).toBe("reload-required");
    expect(status.latestBuildId).toBe("ba9876543210");
  });
});
