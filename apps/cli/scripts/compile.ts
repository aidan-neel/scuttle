import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import pkg from "../package.json" with { type: "json" };

const root = join(import.meta.dirname, "..");
const EMBEDDED_MODULE = /[\\/]src[\\/]embedded\.ts$/;

const VENDORED_SKILLS_DIR = join(root, "..", "..", "vendor", "astack", "skills");

const listFiles = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();

const posixPath = (dir: string, file: string): string => relative(dir, file).split(sep).join("/");

const fileImport = (name: string, file: string): string =>
  `import ${name} from ${JSON.stringify(file)} with { type: "file" };`;

export function embeddedModule(input: { webDist: string; skillsDir: string }): string {
  const webFiles = listFiles(input.webDist);
  const skillFiles = listFiles(input.skillsDir);

  if (!webFiles.includes(join(input.webDist, "index.html"))) {
    throw new Error(`${input.webDist} has no index.html. Build @scuttle/web into it first.`);
  }

  const imports = [
    ...webFiles.map((file, index) => fileImport(`w${index}`, file)),
    ...skillFiles.map((file, index) => fileImport(`s${index}`, file)),
  ];
  const webEntries = webFiles.map(
    (file, index) => `[${JSON.stringify(`/${posixPath(input.webDist, file)}`)}, w${index}]`,
  );
  const skillsHash = createHash("sha256");
  const skillEntries = skillFiles.map((file, index) => {
    const path = posixPath(input.skillsDir, file);
    const executable = (statSync(file).mode & 0o111) !== 0;

    skillsHash.update(`${path}\0${executable}\0`).update(readFileSync(file));

    return `{ path: ${JSON.stringify(path)}, file: s${index}, executable: ${executable} }`;
  });

  return `${imports.join("\n")}
export const embeddedWebAssets = new Map([${webEntries.join(", ")}]);
export const embeddedSkills = [${skillEntries.join(", ")}];
export const embeddedSkillsId = ${JSON.stringify(skillsHash.digest("hex"))};
`;
}

export async function compileCli(options: {
  outfile: string;
  webDist: string;
  skillsDir?: string;
  target?: Bun.Build.CompileTarget;
}): Promise<void> {
  const contents = embeddedModule({
    webDist: options.webDist,
    skillsDir: options.skillsDir ?? VENDORED_SKILLS_DIR,
  });
  const result = await Bun.build({
    entrypoints: [join(root, "src/main.ts")],
    minify: true,
    bytecode: true,
    format: "esm",
    define: { __SCUTTLE_VERSION__: JSON.stringify(pkg.version) },
    compile:
      options.target === undefined
        ? { outfile: options.outfile }
        : { target: options.target, outfile: options.outfile },
    plugins: [
      {
        name: "scuttle-embedded-files",
        setup(build) {
          build.onLoad({ filter: EMBEDDED_MODULE }, () => ({ contents, loader: "ts" }));
        },
      },
    ],
  });

  if (!result.success) {
    for (const log of result.logs) console.error(log);

    throw new Error(`compiling ${options.outfile} failed`);
  }
}
