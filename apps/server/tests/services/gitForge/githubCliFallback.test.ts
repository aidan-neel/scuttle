import { afterAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { handleApiRequest } from "../../../src/httpRoutes.ts";
import { makeAppLayer } from "../../../src/server.ts";
import type { CommandRunner } from "../../../src/services/gitForge/processRunner.ts";
import { removeDir } from "../../support/removeDir.ts";

const CLI_TOKEN = "gho_clitokenclitokenclitokenclitoken00";

const repoJson = JSON.stringify([
  {
    full_name: "octo/private-notes",
    name: "private-notes",
    owner: { login: "octo" },
    description: null,
    private: true,
    default_branch: "main",
    clone_url: "https://github.com/octo/private-notes.git",
    ssh_url: "git@github.com:octo/private-notes.git",
    html_url: "https://github.com/octo/private-notes",
  },
]);

describe("GitHub without a saved sign-in", () => {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-gh-cli-"));
  const calls: Array<{ argv: ReadonlyArray<string>; env: Record<string, string> }> = [];
  const reply = (exitCode: number, stdout: string, stderr = "") =>
    Effect.succeed({ exitCode, stdout, stderr, timedOut: false });
  const runner: CommandRunner = (argv, options) => {
    calls.push({ argv, env: { ...options?.env } });
    const command = argv.slice(0, 3).join(" ");
    if (command === "gh --version") return reply(0, "gh version 2.62.0 (2026-10-01)");
    if (command === "gh auth status") return reply(0, "", "✓ Logged in to github.com account octo");
    if (command === "gh auth token") return reply(0, `${CLI_TOKEN}\n`);
    if (argv[0] === "gh" && argv[1] === "api") return reply(0, repoJson);
    if (argv.includes("clone")) return reply(128, "", "fatal: could not read from remote");
    return reply(127, "", "not found");
  };
  const runtime = ManagedRuntime.make(
    makeAppLayer(
      { dbPath: ":memory:" },
      {
        githubOAuthClientId: null,
        homeDir: home,
        runner,
        fetch: () => Promise.reject(new Error("network disabled in tests")),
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

  afterAll(async () => {
    await runtime.dispose();
    removeDir(home);
  });

  it("lists repositories through the logged-in gh CLI", async () => {
    const listed = await call("GET", "/api/git/github/repos");

    expect(listed.json).toMatchObject({
      authSource: "gh-cli",
      items: [{ fullName: "octo/private-notes", isPrivate: true }],
    });
  });

  it("clones with the gh session token through the environment and redacts it on failure", async () => {
    const failed = await call("POST", "/api/git/github/repos/clone", {
      fullName: "octo/private-notes",
      destination: "~/notes",
    });

    expect(failed.status).toBe(422);
    expect(failed.json.error).toContain("could not read from remote");
    const clone = calls.find((entry) => entry.argv.includes("clone"));
    expect(clone?.env["SCUTTLE_GIT_CLONE_TOKEN"]).toBe(CLI_TOKEN);
    expect(clone?.argv.join(" ")).not.toContain(CLI_TOKEN);
    expect(failed.text).not.toContain(CLI_TOKEN);
  });
});
