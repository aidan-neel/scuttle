import { describe, expect, test } from "bun:test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { CloudProject } from "../src/cloud.ts";
import { InstallCloudProjectRequest } from "../src/cloudLocal.ts";
import { expandRepoShorthand, parseGitRemote, parseRepoInput } from "../src/gitRemoteUrl.ts";

const remoteOf = (input: string) => {
  const parsed = parseGitRemote(input);
  if (!parsed.ok) throw new Error(`Expected ${input} to parse: ${parsed.reason}`);

  return parsed.remote;
};

const reasonFor = (input: string) => {
  const parsed = parseGitRemote(input);
  if (parsed.ok) throw new Error(`Expected ${input} to be rejected.`);

  return parsed.reason;
};

describe("parseGitRemote", () => {
  test("strips user and token from an https remote, along with query and fragment", () => {
    const remote = remoteOf(
      "https://ada:ghp_secretsecretsecret@github.com/aidan-neel/scuttle.git?x=1#y",
    );

    expect(remote.url).toBe("https://github.com/aidan-neel/scuttle.git");
    expect(JSON.stringify(remote)).not.toContain("ghp_");
    expect(JSON.stringify(remote)).not.toContain("ada");
  });

  test("keeps the ssh user but drops an ssh password", () => {
    expect(remoteOf("ssh://git:hunter2@example.org:2222/team/app.git").url).toBe(
      "ssh://git@example.org:2222/team/app.git",
    );
  });

  test("maps the same GitHub repo over SSH and HTTPS to one project id", () => {
    const ids = [
      "git@github.com:aidan-neel/scuttle.git",
      "https://github.com/aidan-neel/scuttle",
      "https://token@github.com/Aidan-Neel/Scuttle.git/",
      "ssh://git@ssh.github.com:443/aidan-neel/scuttle.git",
      "aidan-neel/scuttle",
    ].map((input) => {
      const parsed = parseRepoInput(input);
      if (!parsed.ok) throw new Error(parsed.reason);
      return String(parsed.remote.projectId);
    });

    expect(new Set(ids)).toEqual(new Set(["github:aidan-neel/scuttle"]));
  });

  test("names GitHub repos by owner/repo and other hosts by host and path", () => {
    expect(remoteOf("git@github.com:a/b.git")).toMatchObject({ githubRepo: "a/b", name: "b" });
    expect(remoteOf("https://gitlab.example.com/group/sub/app.git")).toMatchObject({
      projectId: "git:gitlab.example.com/group/sub/app",
      githubRepo: null,
      name: "app",
    });
    expect(String(remoteOf("git@gitlab.example.com:group/sub/app.git").projectId)).toBe(
      "git:gitlab.example.com/group/sub/app",
    );
  });

  test("rejects file remotes, unknown schemes, and flag-like input", () => {
    expect(reasonFor("file:///home/ada/repo.git")).toContain("file://");
    expect(reasonFor("git://example.org/a/b.git")).toContain("https://");
    expect(reasonFor("--upload-pack=touch /tmp/x")).toContain("spaces");
    expect(reasonFor("-uhttps://github.com/a/b")).toContain("“-”");
    expect(reasonFor("ssh://-oProxyCommand=calc/a/b")).toContain("host");
    expect(reasonFor("git@github.com:-evil/b.git")).toContain("-evil");
  });

  test("rejects whitespace, control characters, traversal, and missing owners", () => {
    expect(reasonFor("https://github.com/a/b c")).toContain("spaces");
    expect(reasonFor("https://github.com/a/b\u0007")).toContain("control");
    expect(reasonFor("https://github.com/a/../b")).toContain("..");
    expect(reasonFor("https://github.com/scuttle")).toContain("owner");
    expect(reasonFor("")).toContain("Enter");
  });
});

describe("expandRepoShorthand", () => {
  test("turns owner/repo into a GitHub https URL and leaves real URLs alone", () => {
    expect(expandRepoShorthand("aidan-neel/scuttle")).toBe(
      "https://github.com/aidan-neel/scuttle.git",
    );
    expect(expandRepoShorthand("github.com/a/b.git")).toBe("https://github.com/a/b.git");
    expect(expandRepoShorthand("git@github.com:a/b.git")).toBe("git@github.com:a/b.git");
    expect(expandRepoShorthand("./local/path")).toBe("./local/path");
  });
});

describe("cloud project schemas", () => {
  test("accept the Scuttle Connect project shape with optional nullable fields", () => {
    const decoded = Schema.decodeUnknownExit(CloudProject)({
      id: "github:a/b",
      name: "b",
      repoUrl: "https://github.com/a/b.git",
      githubRepo: null,
      updatedAt: "2026-12-08T00:00:00.000Z",
    });

    expect(Exit.isSuccess(decoded)).toBe(true);
  });

  test("refuse an install that names both a clone folder and a folder to link", () => {
    const decoded = Schema.decodeUnknownExit(InstallCloudProjectRequest)({
      destinationDir: "/home/ada/b",
      linkExistingPath: "/home/ada/b",
    });

    expect(Exit.isFailure(decoded)).toBe(true);
  });
});
