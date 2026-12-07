import { afterAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import { isBuiltin } from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { bundleDesktopMainEntry } from "../../../scripts/desktop-payload.ts";

const stageRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-staged-entry-"));

afterAll(() => {
  NodeFS.rmSync(stageRoot, { recursive: true, force: true });
});

const ELECTROBUN_EXTERNALS = ["electrobun", "electrobun/*"];

const isResolvableInWindowsStage = (specifier: string): boolean =>
  isBuiltin(specifier) ||
  specifier === "bun" ||
  specifier.startsWith("bun:") ||
  specifier === "electrobun" ||
  specifier.startsWith("electrobun/");

describe("staged desktop main-process entry", () => {
  it("points the WSL compile and dev stages at their bundled entries", () => {
    const readScript = (name: string) =>
      NodeFS.readFileSync(NodePath.resolve(import.meta.dir, "../../../scripts", name), "utf8");
    const compileScript = readScript("desktop-bundle.ts");
    const devScript = readScript("dev-desktop.ts");

    expect(compileScript).toContain('bundleDesktopMainEntry("index.ts"');
    expect(compileScript).toContain('entrypoint: "src/bun/index.js"');
    expect(compileScript).not.toContain('"src/bun"),');
    expect(devScript).toContain('"dev-shell.ts",');
    expect(devScript).toContain('"src/bun/dev-shell.js"');
    expect(devScript).toContain('entrypoint: "src/bun/dev-shell.js"');
    expect(devScript).not.toContain('"src/bun"),');
  });

  for (const entry of ["index.ts", "dev-shell.ts"]) {
    it(`bundles ${entry} so a stage without node_modules resolves every import`, async () => {
      const stageDir = NodeFS.mkdtempSync(NodePath.join(stageRoot, "stage-"));
      const outfile = NodePath.join(stageDir, "src/bun", entry.replace(/\.ts$/, ".js"));

      await bundleDesktopMainEntry(entry, outfile);

      const imports = new Bun.Transpiler({ loader: "js" })
        .scanImports(NodeFS.readFileSync(outfile, "utf8"))
        .map((scanned) => scanned.path);
      expect(imports).toContain("electrobun/bun");
      expect(imports.filter((specifier) => !isResolvableInWindowsStage(specifier))).toEqual([]);

      const rebuilt = await Bun.build({
        entrypoints: [outfile],
        target: "bun",
        external: ELECTROBUN_EXTERNALS,
        throw: false,
      });
      expect(rebuilt.logs.filter((message) => message.level === "error")).toEqual([]);
      expect(rebuilt.success).toBe(true);
    });
  }
});
