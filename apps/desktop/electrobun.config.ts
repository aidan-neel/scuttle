import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const readDesktopVersion = (): string => {
  const raw: unknown = JSON.parse(
    NodeFS.readFileSync(NodePath.join(import.meta.dirname, "package.json"), "utf8"),
  );
  if (typeof raw !== "object" || raw === null || !("version" in raw)) {
    throw new Error("apps/desktop/package.json has no version.");
  }
  if (typeof raw.version !== "string") {
    throw new Error("apps/desktop/package.json version must be a string.");
  }
  return raw.version;
};

const version = readDesktopVersion();

const payloadDir = process.env.SCUTTLE_DESKTOP_PAYLOAD_DIR;
const copy: Record<string, string> =
  payloadDir === undefined
    ? { "../web/dist": "views/mainview" }
    : {
        [NodePath.join(payloadDir, "web-dist")]: "views/mainview",
        [NodePath.join(payloadDir, "wsl-server")]: "wsl-server",
      };

const vendoredSkillsDir = NodePath.resolve(import.meta.dirname, "../../vendor/astack/skills");
if (NodeFS.existsSync(vendoredSkillsDir)) {
  copy["../../vendor/astack/skills"] = "astack/skills";
}

const hasEnv = (name: string): boolean => (process.env[name]?.trim() ?? "").length > 0;

// Signing and notarization switch on only when their credentials are present, so local
// stable builds and CI without an Apple Developer account still produce a runnable app.
const codesign = hasEnv("ELECTROBUN_DEVELOPER_ID");
const notarize =
  codesign &&
  ((hasEnv("ELECTROBUN_APPLEAPIKEY") &&
    hasEnv("ELECTROBUN_APPLEAPIISSUER") &&
    hasEnv("ELECTROBUN_APPLEAPIKEYPATH")) ||
    (hasEnv("ELECTROBUN_APPLEID") &&
      hasEnv("ELECTROBUN_APPLEIDPASS") &&
      hasEnv("ELECTROBUN_TEAMID")));

export default {
  app: {
    name: "Scuttle",
    identifier: "dev.scuttle.app",
    version,
  },
  build: {
    bun: {
      entrypoint: "src/bun/index.ts",
    },
    copy,
    mac: {
      icons: "assets/icon.iconset",
      codesign,
      notarize,
    },
    linux: {
      icon: "assets/icon.png",
    },
    win: {
      icon: "assets/icon.ico",
    },
  },
  runtime: {
    scuttleVersion: version,
  },
  release: {
    // GitHub serves only the newest non-prerelease here, so this feed is stable-channel only.
    baseUrl: "https://github.com/aidan-neel/scuttle/releases/latest/download",
    generatePatch: true,
  },
};
