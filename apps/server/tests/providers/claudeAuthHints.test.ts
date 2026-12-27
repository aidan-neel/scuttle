import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { hasClaudeAuthHints } from "../../src/providers/claudeMcpAndSteer.ts";
import { removeDir } from "../support/removeDir.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    removeDir(tempDirs.pop()!);
  }
});

const makeHome = (): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-claude-auth-"));
  tempDirs.push(dir);

  return dir;
};

const detect = async (options: {
  readonly platform: NodeJS.Platform;
  readonly userHome?: string;
  readonly env?: Record<string, string>;
}) => {
  const services: string[] = [];
  const authed = await hasClaudeAuthHints(
    { env: options.env ?? {}, extraLaunchArgs: [] },
    {
      platform: options.platform,
      userHome: options.userHome ?? makeHome(),
      hasKeychainItem: async (service) => {
        services.push(service);
        return true;
      },
    },
  );

  return { authed, services };
};

describe("hasClaudeAuthHints", () => {
  it("accepts a Keychain sign-in on macOS when no credential file exists", async () => {
    expect(await detect({ platform: "darwin" })).toEqual({
      authed: true,
      services: ["Claude Code-credentials"],
    });
  });

  it.each([".claude.json", ".claude/.credentials.json"])(
    "accepts %s without asking the Keychain",
    async (file) => {
      const userHome = makeHome();
      NodeFS.mkdirSync(NodePath.join(userHome, ".claude"));
      NodeFS.writeFileSync(NodePath.join(userHome, file), "{}");

      expect(await detect({ platform: "darwin", userHome })).toEqual({
        authed: true,
        services: [],
      });
    },
  );

  it("never asks the Keychain on Linux", async () => {
    expect(await detect({ platform: "linux" })).toEqual({ authed: false, services: [] });
  });

  it("does not borrow the default Keychain sign-in for another config folder", async () => {
    const env = { CLAUDE_CONFIG_DIR: makeHome() };

    expect(await detect({ platform: "darwin", env })).toEqual({ authed: false, services: [] });
  });
});
