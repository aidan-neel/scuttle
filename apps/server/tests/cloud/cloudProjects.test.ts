import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { CloudProjectId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { call, json, makeFakeCloud, runCloudApp, signIn, standardHandler } from "./cloudHarness.ts";
import { makeProjectsCloud, serveBareRepo } from "./fakeProjectsCloud.ts";

const dirs = useTempDirs();

const SCUTTLE_ID = "github:aidan-neel/scuttle";

const LEAKY_ORIGIN = "https://ada:ghp_0123456789abcdefghij@github.com/aidan-neel/scuttle.git";

const projectRoute = (id: string, suffix = "") =>
  `/api/cloud/projects/${encodeURIComponent(id)}${suffix}`;

const setup = () => {
  const home = NodeFS.realpathSync(dirs.make("scuttle-home-"));
  const cloud = makeProjectsCloud();
  const fake = makeFakeCloud(cloud.handler);
  const options = { dataDir: dirs.make("scuttle-cloud-"), fake, cloudProjects: { homeDir: home } };

  return { home, cloud, fake, options };
};

const seed = (
  cloud: ReturnType<typeof makeProjectsCloud>,
  id: string,
  name: string,
  repoUrl: string,
) =>
  cloud.projects.set(id, {
    id: CloudProjectId.make(id),
    name,
    repoUrl,
    githubRepo: null,
    defaultBranch: "main",
    updatedAt: new Date().toISOString(),
  });

const entriesOf = (body: unknown) => (body as { readonly entries: ReadonlyArray<unknown> }).entries;

describe("cloud project sync", () => {
  it("pushes local git projects with credentials stripped and lists them as installed", async () => {
    const { home, fake, options } = setup();
    const repo = makeTempGitRepo(home, "scuttle", { origin: LEAKY_ORIGIN });

    await runCloudApp(options, () =>
      Effect.gen(function* () {
        yield* signIn;
        yield* call("POST", "/api/projects", { path: repo });

        const listed = yield* call("GET", "/api/cloud/projects");
        expect(listed.body).toMatchObject({ kind: "ready", autoSync: true });
        expect(entriesOf(listed.body)).toEqual([
          expect.objectContaining({
            status: "installed",
            localPath: repo,
            project: expect.objectContaining({
              id: SCUTTLE_ID,
              repoUrl: "https://github.com/aidan-neel/scuttle.git",
              githubRepo: "aidan-neel/scuttle",
            }),
          }),
        ]);

        const pushed = fake.calls.filter((entry) => entry.url.endsWith("/v1/projects/sync"));
        expect(pushed).toHaveLength(1);
        expect(pushed[0]?.body).not.toContain("ghp_");
        expect(pushed[0]?.body).not.toContain("ada:");
        expect(pushed[0]?.body).not.toContain(home);
      }),
    );
  });

  it("removes a project from the cloud without touching its files, and never pushes it back", async () => {
    const { home, cloud, fake, options } = setup();
    const repo = makeTempGitRepo(home, "scuttle", { origin: LEAKY_ORIGIN });

    await runCloudApp(options, () =>
      Effect.gen(function* () {
        yield* signIn;
        yield* call("POST", "/api/projects", { path: repo });
        yield* call("POST", "/api/cloud/projects/sync");

        const removed = yield* call("DELETE", projectRoute(SCUTTLE_ID));
        expect(removed.status).toBe(204);
        expect(cloud.projects.get(SCUTTLE_ID)?.deletedAt).toEqual(expect.any(String));
        expect(NodeFS.existsSync(NodePath.join(repo, "README.md"))).toBe(true);

        const pushesBefore = fake.calls.filter((entry) => entry.url.endsWith("/sync")).length;
        const resynced = yield* call("POST", "/api/cloud/projects/sync");
        expect(entriesOf(resynced.body)).toEqual([]);
        expect(fake.calls.filter((entry) => entry.url.endsWith("/sync")).length).toBe(pushesBefore);

        const local = yield* call("GET", "/api/projects");
        expect(local.body).toEqual([expect.objectContaining({ path: repo })]);
      }),
    );
  });

  it("installs an available project by cloning it into the suggested folder", async () => {
    const { home, cloud, options } = setup();
    const served = serveBareRepo(dirs.make("scuttle-remote-"), "acme", "daylight");
    const id = "git:127.0.0.1/acme/daylight";
    seed(cloud, id, "daylight", served.url);

    try {
      await runCloudApp(options, (events) =>
        Effect.gen(function* () {
          yield* signIn;
          const listed = yield* call("GET", "/api/cloud/projects");
          const suggestedPath = NodePath.join(home, "Projects", "daylight");
          expect(entriesOf(listed.body)).toEqual([
            expect.objectContaining({ status: "available", suggestedPath }),
          ]);

          const installed = yield* call("POST", projectRoute(id, "/install"), {});
          expect(installed.body).toMatchObject({
            action: "cloned",
            project: { path: suggestedPath },
          });
          expect(NodeFS.readFileSync(NodePath.join(suggestedPath, "README.md"), "utf8")).toBe(
            "# daylight\n",
          );
          expect(events.some((event) => event.kind === "project.upserted")).toBe(true);

          const after = yield* call("GET", "/api/cloud/projects");
          expect(entriesOf(after.body)).toEqual([
            expect.objectContaining({ status: "installed", localPath: suggestedPath }),
          ]);
        }),
      );
    } finally {
      served.stop();
    }
  });

  it("links an existing clone with the same remote and refuses one with a different remote", async () => {
    const { home, cloud, options } = setup();
    seed(cloud, "github:acme/obsidian", "obsidian", "git@github.com:acme/obsidian.git");
    const clone = makeTempGitRepo(home, "obsidian", { origin: "https://github.com/acme/obsidian" });
    const other = makeTempGitRepo(home, "other", { origin: "https://github.com/acme/other" });

    await runCloudApp(options, () =>
      Effect.gen(function* () {
        yield* signIn;
        yield* call("GET", "/api/cloud/projects");
        const route = projectRoute("github:acme/obsidian", "/install");

        const wrong = yield* call("POST", route, { linkExistingPath: other });
        expect(wrong.status).toBe(409);

        const linked = yield* call("POST", route, { linkExistingPath: clone });
        expect(linked.body).toMatchObject({ action: "linked", project: { path: clone } });
      }),
    );
  });

  it("refuses traversal, folders outside home, occupied folders, and unknown projects", async () => {
    const { home, cloud, options } = setup();
    seed(cloud, "github:acme/obsidian", "obsidian", "https://github.com/acme/obsidian.git");
    const occupied = NodePath.join(home, "occupied");
    NodeFS.mkdirSync(occupied);
    NodeFS.writeFileSync(NodePath.join(occupied, "notes.txt"), "keep me\n");

    await runCloudApp(options, () =>
      Effect.gen(function* () {
        yield* signIn;
        yield* call("GET", "/api/cloud/projects");
        const route = projectRoute("github:acme/obsidian", "/install");

        const traversal = yield* call("POST", route, { destinationDir: `${home}/../escape` });
        expect(traversal).toMatchObject({
          status: 400,
          body: { error: expect.stringContaining("..") },
        });

        const outside = yield* call("POST", route, { destinationDir: "/usr/local/obsidian" });
        expect(outside).toMatchObject({
          status: 400,
          body: { error: expect.stringContaining("home") },
        });

        const taken = yield* call("POST", route, { destinationDir: occupied });
        expect(taken.status).toBe(409);
        expect(NodeFS.readFileSync(NodePath.join(occupied, "notes.txt"), "utf8")).toBe("keep me\n");

        const missing = yield* call("POST", projectRoute("github:acme/nope", "/install"), {});
        expect(missing.status).toBe(404);
      }),
    );
  });

  it("adds a repo by URL: clones it, strips credentials, and syncs it", async () => {
    const { home, cloud, fake, options } = setup();
    const served = serveBareRepo(dirs.make("scuttle-remote-"), "acme", "daylight");
    const withCredentials = served.url.replace("http://", "http://ada:hunter2@");
    const destinationDir = NodePath.join(home, "code", "daylight");

    try {
      await runCloudApp(options, () =>
        Effect.gen(function* () {
          yield* signIn;
          const added = yield* call("POST", "/api/cloud/projects", {
            repoUrl: withCredentials,
            install: true,
            destinationDir,
          });
          expect(added.body).toMatchObject({
            kind: "installed",
            action: "cloned",
            synced: true,
            cloudProject: { repoUrl: served.url },
            project: { path: destinationDir },
          });
          expect(JSON.stringify([...cloud.projects.values()])).not.toContain("hunter2");
          expect(fake.calls.every((entry) => !(entry.body ?? "").includes("hunter2"))).toBe(true);

          const shorthand = yield* call("POST", "/api/cloud/projects", {
            repoUrl: "aidan-neel/scuttle",
          });
          expect(shorthand.body).toMatchObject({
            kind: "added",
            cloudProject: { id: SCUTTLE_ID, repoUrl: "https://github.com/aidan-neel/scuttle.git" },
          });

          const injected = yield* call("POST", "/api/cloud/projects", {
            repoUrl: "--upload-pack=touch",
          });
          expect(injected.status).toBe(400);
        }),
      );
    } finally {
      served.stop();
    }
  });

  it("reports an older Connect server without project sync and keeps settings working", async () => {
    const { home, options } = setup();
    const repo = makeTempGitRepo(home, "scuttle", { origin: LEAKY_ORIGIN });
    const fake = makeFakeCloud((entry) =>
      new URL(entry.url).pathname.startsWith("/v1/projects")
        ? json({ error: "Not found" }, 404)
        : standardHandler(entry),
    );

    await runCloudApp({ ...options, fake }, () =>
      Effect.gen(function* () {
        const signedOut = yield* call("GET", "/api/cloud/projects");
        expect(signedOut.body).toEqual({ kind: "signed-out" });

        yield* signIn;
        yield* call("POST", "/api/projects", { path: repo });
        const listed = yield* call("GET", "/api/cloud/projects");
        expect(listed).toEqual({
          status: 200,
          body: {
            kind: "unsupported",
            message: "Project sync needs the latest Scuttle Connect server.",
          },
        });

        const status = yield* call("GET", "/api/cloud/status");
        expect(status.body).toMatchObject({ account: { kind: "signed-in" } });
        const local = yield* call("GET", "/api/projects");
        expect(local.body).toEqual([expect.objectContaining({ path: repo })]);
      }),
    );
  });
});
