import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { handleApiRequest } from "../../../src/httpRoutes.ts";
import { makeAppLayer } from "../../../src/server.ts";
import { FORGE_ACCOUNTS_FILE } from "../../../src/services/gitForge/forgeAccounts.ts";
import { githubCloneArgv } from "../../../src/services/gitForge/githubClone.ts";
import { type CommandRunner, runCommand } from "../../../src/services/gitForge/processRunner.ts";
import { removeDir } from "../../support/removeDir.ts";
import { expectMode } from "../../support/platform.ts";

const TOKEN = "gho_abcdefghijklmnopqrstuvwxyz0123456789";

const wireRepo = (fullName: string, extra: Record<string, unknown> = {}) => {
  const [owner, name] = fullName.split("/");
  return {
    full_name: fullName,
    name,
    owner: { login: owner },
    description: `${name} description`,
    private: true,
    default_branch: "main",
    clone_url: `https://github.com/${fullName}.git`,
    ssh_url: `git@github.com:${fullName}.git`,
    html_url: `https://github.com/${fullName}`,
    language: "TypeScript",
    updated_at: "2026-12-01T00:00:00Z",
    pushed_at: "2026-12-02T00:00:00Z",
    ...extra,
  };
};

const fakeGithub = () => {
  const urls: string[] = [];
  const fetchFn = async (input: string, init?: RequestInit): Promise<Response> => {
    urls.push(input);
    const auth = new Headers(init?.headers).get("Authorization");
    if (input === "https://github.com/login/device/code") {
      return Response.json({
        device_code: "device-1",
        user_code: "ABCD-1234",
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 5,
      });
    }
    if (input === "https://github.com/login/oauth/access_token") {
      return Response.json({ access_token: TOKEN, token_type: "bearer" });
    }
    if (auth !== `Bearer ${TOKEN}`)
      return Response.json({ message: "Bad credentials" }, { status: 401 });
    if (input === "https://api.github.com/user") {
      return Response.json(
        { login: "octo", name: "Octo Cat", avatar_url: "https://avatars.example/octo.png" },
        { headers: { "X-OAuth-Scopes": "repo, read:org" } },
      );
    }
    if (input.startsWith("https://api.github.com/user/repos?")) {
      return Response.json([
        wireRepo("acme/widgets"),
        wireRepo("octo/dotfiles", { private: false }),
      ]);
    }
    if (input === "https://api.github.com/repos/torvalds/linux") {
      return Response.json(wireRepo("torvalds/linux", { private: false }));
    }
    return Response.json({ message: "Not Found" }, { status: 404 });
  };
  return { urls, fetchFn };
};

const git = (cwd: string, ...args: string[]) => {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
};

const listFiles = (dir: string): string[] =>
  NodeFS.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => NodePath.join(entry.parentPath, entry.name));

describe("GitHub repository routes", () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-gh-repos-"));
  const home = NodePath.join(root, "home");
  const dataDir = NodePath.join(root, "data");
  const remotes = NodePath.join(root, "remotes");
  const github = fakeGithub();
  const runnerCalls: Array<{ argv: ReadonlyArray<string>; env: Record<string, string> }> = [];
  const runner: CommandRunner = (argv, options) => {
    runnerCalls.push({ argv, env: { ...options?.env } });
    if (argv[0] !== "git") {
      return Effect.succeed({ exitCode: 127, stdout: "", stderr: "not found", timedOut: false });
    }
    return runCommand(argv, {
      ...options,
      env: {
        ...options?.env,
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: `url.file://${remotes}/.insteadOf`,
        GIT_CONFIG_VALUE_0: "https://github.com/",
      },
    });
  };
  const runtime = ManagedRuntime.make(
    makeAppLayer(
      { dbPath: ":memory:", dataDir },
      {
        githubOAuthClientId: "test-client",
        homeDir: home,
        runner,
        fetch: github.fetchFn,
        now: () => 1_000_000,
      },
    ),
  );

  const call = async (method: string, path: string, body?: unknown) => {
    const request = new Request(`http://scuttle.test${path}`, {
      method,
      ...(body !== undefined
        ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }
        : {}),
    });
    const response = await runtime.runPromise(handleApiRequest(request, new URL(request.url)));
    if (response === null) throw new Error(`No route for ${method} ${path}`);
    const text = await response.text();
    return { status: response.status, text, json: text.length > 0 ? JSON.parse(text) : null };
  };

  beforeAll(() => {
    NodeFS.mkdirSync(home, { recursive: true });
    const work = NodePath.join(root, "work");
    NodeFS.mkdirSync(work);
    git(work, "init", "-q", "-b", "main");
    NodeFS.writeFileSync(NodePath.join(work, "README.md"), "# widgets\n");
    git(work, "add", ".");
    git(work, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "init");
    NodeFS.mkdirSync(NodePath.join(remotes, "acme"), { recursive: true });
    git(root, "clone", "-q", "--bare", work, NodePath.join(remotes, "acme", "widgets.git"));
  });

  afterAll(async () => {
    await runtime.dispose();
    removeDir(root);
  });

  it("asks the user to sign in when there is no GitHub credential and no gh", async () => {
    const listed = await call("GET", "/api/git/github/repos");

    expect(listed.status).toBe(401);
    expect(listed.json.error).toContain("Sign in with GitHub");
  });

  it("signs in with the device flow and stores the token owner-only", async () => {
    const started = await call("POST", "/api/git/forges/github/device/start");
    expect(started.json).toMatchObject({ userCode: "ABCD-1234" });

    const done = await call("POST", "/api/git/forges/github/device/poll", {
      flowId: started.json.flowId,
    });

    expect(done.json.kind).toBe("complete");
    expect(done.json.status).toMatchObject({
      connected: true,
      authSource: "oauth",
      username: "octo",
      displayName: "Octo Cat",
      avatarUrl: "https://avatars.example/octo.png",
      scopes: ["repo", "read:org"],
      cliInstalled: false,
    });
    expect(done.text).not.toContain(TOKEN);
    const file = NodePath.join(dataDir, FORGE_ACCOUNTS_FILE);
    expectMode(file, 0o600);
  });

  it("lists repositories sorted by push and filters by a search query", async () => {
    const all = await call("GET", "/api/git/github/repos?perPage=50");
    expect(all.json.authSource).toBe("oauth");
    expect(all.json.items.map((repo: { fullName: string }) => repo.fullName)).toEqual([
      "acme/widgets",
      "octo/dotfiles",
    ]);
    expect(github.urls).toContain(
      "https://api.github.com/user/repos?sort=pushed&per_page=100&affiliation=owner,collaborator,organization_member",
    );

    const filtered = await call("GET", "/api/git/github/repos?q=dotf");
    expect(filtered.json.items).toHaveLength(1);
    expect(filtered.json.items[0]).toMatchObject({ fullName: "octo/dotfiles", isPrivate: false });
  });

  it("resolves a pasted GitHub URL to that repository", async () => {
    const listed = await call(
      "GET",
      `/api/git/github/repos?q=${encodeURIComponent("https://github.com/torvalds/linux.git")}`,
    );

    expect(listed.json.items.map((repo: { fullName: string }) => repo.fullName)).toEqual([
      "torvalds/linux",
    ]);
  });

  it("clones a private repository without leaving the token in .git", async () => {
    const created = await call("POST", "/api/git/github/repos/clone", {
      fullName: "acme/widgets",
      destination: "~/code/widgets",
    });

    const destination = NodePath.join(home, "code", "widgets");
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ path: destination, name: "widgets", isGitRepo: true });
    expect(NodeFS.readFileSync(NodePath.join(destination, "README.md"), "utf8")).toBe(
      "# widgets\n",
    );
    expect(git(destination, "config", "--local", "remote.origin.url")).toBe(
      "https://github.com/acme/widgets.git",
    );
    for (const file of listFiles(NodePath.join(destination, ".git"))) {
      expect(NodeFS.readFileSync(file).includes(TOKEN)).toBe(false);
    }
    const clone = runnerCalls.find((entry) => entry.argv.includes("clone"));
    expect(clone?.argv.join(" ")).not.toContain(TOKEN);
    expect(clone?.argv).toContain("--");
    expect(clone?.env["SCUTTLE_GIT_CLONE_TOKEN"]).toBe(TOKEN);
    expect(created.text).not.toContain(TOKEN);
  });

  it.each([
    ["~/code/../../escape", "can't contain"],
    ["/etc/scuttle-clone", "inside your home folder"],
    ["code/relative", "Enter a full folder path"],
    ["~/code/widgets", "not empty"],
  ])("refuses the clone destination %s", async (destination, message) => {
    const refused = await call("POST", "/api/git/github/repos/clone", {
      fullName: "acme/widgets",
      destination,
    });

    expect(refused.status).toBe(400);
    expect(refused.json.error).toContain(message);
  });

  it("refuses a repository name that is not owner/name", async () => {
    const refused = await call("POST", "/api/git/github/repos/clone", {
      fullName: "--upload-pack=evil",
      destination: "~/code/evil",
    });

    expect(refused.status).toBe(400);
    expect(NodeFS.existsSync(NodePath.join(home, "code", "evil"))).toBe(false);
  });

  it("signs out and removes the token from disk", async () => {
    const removed = await call("DELETE", "/api/git/forges/github");

    expect(removed.json).toMatchObject({ connected: false, authSource: "none" });
    const file = NodeFS.readFileSync(NodePath.join(dataDir, FORGE_ACCOUNTS_FILE), "utf8");
    expect(file).not.toContain(TOKEN);
    expect((await call("GET", "/api/git/github/repos")).status).toBe(401);
  });
});

describe("clone credential helper", () => {
  it("answers git's credential request with the token from the environment only", () => {
    const argv = githubCloneArgv("acme/widgets", "/unused", true);
    const config = argv.slice(1, argv.indexOf("clone"));
    const result = Bun.spawnSync(["git", ...config, "credential", "fill"], {
      stdin: Buffer.from("protocol=https\nhost=github.com\npath=acme/widgets.git\n\n"),
      env: { ...process.env, SCUTTLE_GIT_CLONE_TOKEN: TOKEN, GIT_TERMINAL_PROMPT: "0" },
      stdout: "pipe",
      stderr: "pipe",
    });

    expect(result.stdout.toString()).toContain(`password=${TOKEN}`);
    expect(result.stdout.toString()).toContain("username=x-access-token");
    expect(argv.join(" ")).not.toContain(TOKEN);
  });
});
