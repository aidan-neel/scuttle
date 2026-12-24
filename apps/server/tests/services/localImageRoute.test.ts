import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as ServerConfig from "../../src/config.ts";
import { handleLocalImageApiRequest } from "../../src/localImageRoutes.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as LocalImageService from "../../src/services/LocalImageService.ts";
import { JPEG_BYTES, PNG_BYTES } from "../support/imageBytes.ts";
import { removeDir } from "../support/removeDir.ts";
import { CAN_LINK_FILES, linkDir } from "../support/platform.ts";

const THREAD_ID = "thread-local-image";

const makeRuntime = (base: string) => {
  const config = ServerConfig.layer({ dbPath: ":memory:", dataDir: NodePath.join(base, "data") });
  const sqlite = Sqlite.layer.pipe(Layer.provide(config));
  const service = LocalImageService.layer({
    homeDir: NodePath.join(base, "home"),
    tmpDir: NodePath.join(base, "tmp"),
  }).pipe(Layer.provide(config), Layer.provide(sqlite));
  return ManagedRuntime.make(Layer.mergeAll(sqlite, service));
};

describe("GET /api/threads/:threadId/local-image", () => {
  let base = "";
  let work = "";
  let runtime: ReturnType<typeof makeRuntime>;

  const write = (relative: string, bytes: Uint8Array | string = PNG_BYTES) => {
    const path = NodePath.join(base, relative);
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    NodeFS.writeFileSync(path, bytes);
    return path;
  };

  const get = async (target: string, threadId = THREAD_ID, suffix = "") => {
    const url = new URL(`http://127.0.0.1/api/threads/${threadId}/local-image${suffix}`);
    url.searchParams.set("path", target);
    const response = await runtime.runPromise(
      handleLocalImageApiRequest(new Request(url.href), url),
    );
    if (response === null) throw new Error("The route did not match.");
    return response;
  };

  beforeEach(async () => {
    base = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-local-image-")),
    );
    work = NodePath.join(base, "work");
    for (const dir of ["work", "tmp", "home/scratchpad", "outside", "data"]) {
      NodeFS.mkdirSync(NodePath.join(base, dir), { recursive: true });
    }
    runtime = makeRuntime(base);
    const { db } = await runtime.runPromise(Effect.service(Sqlite.SqliteDatabase));
    const now = new Date().toISOString();
    db.query(
      "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p1', 'p1', ?, ?, ?)",
    ).run(work, now, now);
    db.query(
      "INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at) VALUES (?, 'p1', 'p1', 't', 'local', 'main', ?, 'claude', 'claude', 'm', '{\"kind\":\"idle\"}', ?, ?)",
    ).run(THREAD_ID, work, now, now);
  });

  afterEach(async () => {
    await runtime.dispose();
    removeDir(base);
  });

  it("serves a PNG by relative, absolute, and file:// path with safe headers", async () => {
    const shot = write("work/screens/shot.png");
    for (const target of ["screens/shot.png", "./screens/shot.png", shot]) {
      const response = await get(target);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("image/png");
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(response.headers.get("Cache-Control")).toBe("private, max-age=60");
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG_BYTES);
    }
    expect((await get(NodeURL.pathToFileURL(shot).href)).status).toBe(200);
  });

  it("serves images from the temp folder and ~/scratchpad", async () => {
    const jpeg = write("tmp/run/shot.jpg", JPEG_BYTES);
    const scratch = write("home/scratchpad/shot.png");
    expect((await get(jpeg)).headers.get("Content-Type")).toBe("image/jpeg");
    expect((await get(scratch)).status).toBe(200);
  });

  it("rejects paths that leave the allowed folders by traversal or a linked folder", async () => {
    const outside = write("outside/private.png");
    linkDir(NodePath.dirname(outside), NodePath.join(work, "linked"));
    for (const target of [outside, "../outside/private.png", "linked/private.png"]) {
      expect((await get(target)).status).toBe(404);
    }
  });

  it.skipIf(!CAN_LINK_FILES)("rejects a symlink to an image outside the folders", async () => {
    NodeFS.symlinkSync(write("outside/private.png"), NodePath.join(work, "link.png"));
    expect((await get("link.png")).status).toBe(404);
  });

  it("rejects credential folders even inside an allowed root", async () => {
    write("home/scratchpad/.ssh/id_rsa", "-----BEGIN OPENSSH PRIVATE KEY-----");
    const key = write("home/scratchpad/.ssh/id_rsa.png");
    write("work/.env.png");
    for (const target of [key, "../home/scratchpad/.ssh/id_rsa", ".env.png"]) {
      expect((await get(target)).status).toBe(404);
    }
  });

  it("rejects text, HTML, and SVG files whether or not they claim an image extension", async () => {
    write("work/notes.txt", "secret");
    write("work/page.html", "<script>alert(1)</script>");
    write("work/fake.png", "<script>alert(1)</script>");
    write("work/vector.svg", '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
    expect((await get("notes.txt")).status).toBe(404);
    expect((await get("page.html")).status).toBe(404);
    expect((await get("vector.svg")).status).toBe(404);
    expect((await get("fake.png")).status).toBe(400);
  });

  it("rejects images over the size limit, unknown threads, and a missing path", async () => {
    const huge = write("work/huge.png");
    NodeFS.truncateSync(huge, 20 * 1024 * 1024 + 1);
    expect((await get("huge.png")).status).toBe(413);
    expect((await get("shot.png", "no-such-thread")).status).toBe(404);
    expect((await get("")).status).toBe(400);
  });

  it("reports whether a path is viewable with a 200 status, reading only the signature", async () => {
    write("work/shot.png");
    write("work/fake.png", "API_KEY=not-an-image");
    const status = async (target: string) => {
      const response = await get(target, THREAD_ID, "/status");
      expect(response.status).toBe(200);
      return await response.json();
    };
    expect(await status("shot.png")).toEqual({ kind: "viewable", mimeType: "image/png" });
    for (const target of ["fake.png", "missing.png", "../outside/private.png"]) {
      expect(await status(target)).toMatchObject({ kind: "unavailable" });
    }
  });
});
