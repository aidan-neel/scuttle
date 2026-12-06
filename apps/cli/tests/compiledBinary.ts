import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { compileCli } from "../scripts/compile.ts";

export const WEB_FILES = {
  "index.html":
    '<!doctype html><html><head><link rel="stylesheet" href="/assets/app-Ab12Cd.css"></head>' +
    '<body><div id="root"></div><script type="module" src="/assets/app-Ab12Cd.js"></script></body></html>',
  "assets/app-Ab12Cd.js": "document.getElementById('root').textContent = 'Scuttle';",
  "assets/app-Ab12Cd.css": "body { margin: 0 }",
  "assets/font-Ef34Gh.woff2": "wOF2",
  "favicon.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
} as const;

export const SKILL_FILES = {
  "demo/SKILL.md": "---\nname: demo\ndescription: A demo skill.\n---\n\n# Demo\n",
  "demo/scripts/run.sh": "#!/bin/sh\necho demo\n",
} as const;

export interface IsolatedBinary {
  bin: string;
  cwd: string;
  home: string;
  env: Record<string, string>;
  cleanup: () => void;
}

const writeTree = (dir: string, files: Readonly<Record<string, string>>) => {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
};

/** Compiles the CLI with a small web build and skill, then copies it alone into an empty directory. */
export async function compileIsolatedBinary(): Promise<IsolatedBinary> {
  const root = mkdtempSync(join(tmpdir(), "scuttle-binary-test-"));
  const webDist = join(root, "web");
  const skillsDir = join(root, "skills");

  writeTree(webDist, WEB_FILES);
  writeTree(skillsDir, SKILL_FILES);
  chmodSync(join(skillsDir, "demo/scripts/run.sh"), 0o755);

  await compileCli({ outfile: join(root, "build", "scuttle"), webDist, skillsDir });

  const cwd = join(root, "run");
  const home = join(root, "home");
  const emptyPath = join(root, "empty-path");

  for (const dir of [cwd, home, emptyPath]) mkdirSync(dir);

  const bin = join(cwd, "scuttle");

  copyFileSync(join(root, "build", "scuttle"), bin);
  rmSync(join(root, "build"), { recursive: true });
  rmSync(webDist, { recursive: true });
  rmSync(skillsDir, { recursive: true });

  return {
    bin,
    cwd,
    home,
    env: { HOME: home, PATH: emptyPath, DO_NOT_TRACK: "1", SCUTTLE_GITHUB_ISSUE_SYNC: "off" },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}
