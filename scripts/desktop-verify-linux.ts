import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { log, REPO_ARTIFACTS_DIR } from "./compile-desktop-shared.ts";
import type { MacCheck as PackageCheck } from "./desktop-macos.ts";
import { withPrivateTempDir } from "./desktop-payload.ts";
import { extractAppImage, extractDeb, readDebFields } from "./desktop-unpack.ts";
import {
  checkSignatureFile,
  findOne,
  reportChecks,
  smokeBootServer,
} from "./desktop-verify-shared.ts";
import { checkBundleLayout, resolveBundleLayout } from "./e2e/desktopBundle.ts";

const USAGE = `Usage: bun scripts/desktop-verify-linux.ts [options]

Unpacks the Tauri AppImage and .deb and checks what they install: the app executable, the
scuttle-bun sidecar, the server, web and skills resources, the package metadata, and a boot of
the bundled server with the bundled Bun. Runs only on Linux and needs dpkg-deb.

Options:
  --artifacts <dir>     Directory with the .AppImage and .deb (default: apps/desktop/artifacts)
  --require-signature   Require the updater signatures (.AppImage.sig and .deb.sig)
  --help                Show this help
`;

const ELF_MAGIC = "\u007fELF";

const isElf = (path: string): boolean =>
  NodeFS.readFileSync(path).subarray(0, 4).toString("latin1") === ELF_MAGIC;

const errorCheck = (label: string, error: unknown): PackageCheck => ({
  label,
  ok: false,
  detail: error instanceof Error ? error.message : String(error),
});

const checkAppImage = async (
  appImage: string,
  workDir: string,
): Promise<ReadonlyArray<PackageCheck>> => {
  const elf = { label: "AppImage is an ELF executable", ok: isElf(appImage), detail: appImage };
  const into = NodePath.join(workDir, "appimage");
  NodeFS.mkdirSync(into);
  try {
    const layout = resolveBundleLayout(await extractAppImage(appImage, into));
    return [elf, ...checkBundleLayout(layout), ...(await smokeBootServer(layout))];
  } catch (error) {
    return [elf, errorCheck("AppImage extracts with --appimage-extract", error)];
  }
};

const checkDeb = async (deb: string, workDir: string): Promise<ReadonlyArray<PackageCheck>> => {
  try {
    const fields = await readDebFields(deb, ["Package", "Version", "Architecture"]);
    const layout = resolveBundleLayout(await extractDeb(deb, NodePath.join(workDir, "deb")));
    return [
      {
        label: ".deb names its package, version and amd64 architecture",
        ok:
          (fields.Package ?? "") !== "" &&
          (fields.Version ?? "") !== "" &&
          fields.Architecture === "amd64",
        detail: JSON.stringify(fields),
      },
      ...checkBundleLayout(layout).map((check) => ({ ...check, label: `.deb ${check.label}` })),
    ];
  } catch (error) {
    return [errorCheck(".deb unpacks with dpkg-deb", error)];
  }
};

const verifyPackages = (artifactsDir: string, requireSignature: boolean) =>
  withPrivateTempDir("scuttle-linux-verify-", async (workDir) => {
    const appImage = findOne(artifactsDir, /\.AppImage$/);
    const deb = findOne(artifactsDir, /\.deb$/);
    log(`=== AppImage: ${appImage} ===`);
    log(`=== Debian package: ${deb} ===`);
    return [
      checkSignatureFile(appImage, requireSignature),
      ...(await checkAppImage(appImage, workDir)),
      checkSignatureFile(deb, requireSignature),
      ...(await checkDeb(deb, workDir)),
    ];
  });

const main = async (argv: ReadonlyArray<string>): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      artifacts: { type: "string" },
      "require-signature": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    log(USAGE);
    return 0;
  }
  if (process.platform !== "linux") {
    log("desktop-verify-linux needs Linux: it runs the AppImage and unpacks the .deb.");
    return 1;
  }

  const artifactsDir = NodePath.resolve(values.artifacts ?? REPO_ARTIFACTS_DIR);
  return reportChecks(
    await verifyPackages(artifactsDir, values["require-signature"]),
    "Linux package",
  );
};

process.exitCode = await main(process.argv.slice(2));
