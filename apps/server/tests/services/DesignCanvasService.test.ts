import { afterEach, describe, expect, it } from "bun:test";
import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type * as C from "@scuttle/contracts";
import { DesignArtboardId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import { handleDesignRoute } from "../../src/designRoutes.ts";
import { DESIGN_MCP_TOOLS, dispatchDesignMcpTool } from "../../src/mcp/designMcpTools.ts";
import type { McpSessionContext } from "../../src/mcp/McpSessionRegistry.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { findChromiumExecutable } from "../../src/services/browser/findChromium.ts";
import * as DesignCanvasService from "../../src/services/DesignCanvasService.ts";
import * as htmlOps from "../../src/services/design/designHtmlOps.ts";
import * as EventBus from "../../src/services/EventBus.ts";

const run = Effect.runPromise;
const tempDirs: string[] = [];
const makeTempDir = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-design-test-"));
  tempDirs.push(dir);
  return dir;
};
afterEach(() => {
  while (tempDirs.length > 0) NodeFS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

type DesignSvc = DesignCanvasService.DesignCanvasService["Service"];

const route = (svc: DesignSvc, method: string, path: string, body?: unknown) =>
  run(
    handleDesignRoute(
      new Request(`http://localhost${path}`, {
        method,
        headers: { "content-type": "application/json" },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      new URL(`http://localhost${path}`),
      svc,
      method,
    ),
  );

const routeJson = async <T>(svc: DesignSvc, method: string, path: string, body?: unknown) => {
  const res = await route(svc, method, path, body);
  return { status: res?.status, data: (await res!.json()) as T };
};

const call = <T>(
  svc: DesignSvc,
  ctx: McpSessionContext,
  tool: string,
  args: Record<string, unknown> = {},
) => dispatchDesignMcpTool(tool, args, ctx, svc) as Promise<T>;

const withTestLayer = async (
  fn: (
    svc: DesignSvc,
    bus: EventBus.EventBus["Service"],
    db: Database,
    events: C.ServerPushEvent[],
  ) => Promise<void>,
) => {
  const cfg = ServerConfig.layer({ dbPath: ":memory:", dataDir: makeTempDir() });
  const sql = Sqlite.layer.pipe(Layer.provide(cfg));
  const busLayer = EventBus.layer;
  const design = DesignCanvasService.layer().pipe(
    Layer.provide(cfg),
    Layer.provide(sql),
    Layer.provide(busLayer),
  );
  const events: C.ServerPushEvent[] = [];
  await run(
    Effect.scoped(
      Effect.gen(function* () {
        const [bus, { db }, svc] = yield* Effect.all([
          EventBus.EventBus,
          Sqlite.SqliteDatabase,
          DesignCanvasService.DesignCanvasService,
        ]);
        const off = bus.subscribe((e) => events.push(e));
        try {
          yield* Effect.promise(() => fn(svc, bus, db, events));
        } finally {
          off();
        }
      }).pipe(Effect.provide(Layer.mergeAll(cfg, sql, busLayer, design))),
    ),
  );
};

const makeCtx = (threadId: string, projectId: string, providerId?: string): McpSessionContext => ({
  threadId,
  projectId,
  ...(providerId ? { providerId } : {}),
  createdAt: Date.now(),
  lastSeenAt: Date.now(),
});

const makeThread = (id: string, projectId: string, status: C.Thread["status"]): C.Thread => {
  const now = new Date().toISOString();
  return {
    id: ThreadId.make(id),
    projectId: ProjectId.make(projectId),
    projectName: "Proj",
    title: "Design",
    runtime: "local",
    branch: "main",
    cwd: "/tmp",
    modelSelection: {
      providerId: ProviderId.make("claude"),
      providerKind: "claude",
      model: "sonnet",
    },
    runtimeMode: "auto",
    interactionMode: "default",
    status,
    createdAt: now,
    updatedAt: now,
  };
};

const seedThread = (db: Database, id: string, projectId: string) => {
  const now = new Date().toISOString();
  db.query(
    "INSERT OR IGNORE INTO projects (id, name, path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
  ).run(projectId, projectId, `/tmp/${projectId}`, now, now);
  db.query(
    "INSERT OR IGNORE INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at) VALUES (?, ?, ?, 'Design', 'local', 'main', '/tmp', 'claude', 'claude', 'sonnet', '{\"kind\":\"idle\"}', ?, ?)",
  ).run(id, projectId, projectId, now, now);
};

const h = htmlOps;

describe("designHtmlOps", () => {
  it("handles node IDs, write modes, styles, text, rename, duplicate, and delete", () => {
    const init = h.ensureNodeIds('<section class="hero"><h1>Hello</h1></section>');
    const [sid, h1Id] = init.assignedIds;
    expect(init.assignedIds.length).toBe(2);
    expect(h.ensureNodeIds(init.html).assignedIds.length).toBe(0);
    expect(sid).toMatch(/^n_[a-f0-9]{8}$/);

    const app = h.applyWriteHtml(init.html, {
      targetNodeId: sid!,
      mode: "insert-children",
      html: "<p>Sub</p>",
    });
    expect(app.assignedIds.length).toBe(1);
    const prep = h.applyWriteHtml(app.html, {
      targetNodeId: sid!,
      mode: "prepend-children",
      html: "<span>Tag</span>",
    });
    const lines = h.summarizeTree(prep.html).split("\n");
    expect(lines[1]).toContain("<span>");
    expect(lines[2]).toContain("<h1>");
    expect(lines[3]).toContain("<p>");

    const rep = h.applyWriteHtml(prep.html, {
      targetNodeId: h1Id!,
      mode: "replace-node",
      html: "<h2>Updated</h2>",
    });
    expect(rep.html).toContain("<h2");
    expect(rep.html).not.toContain("<h1");
    expect(
      h
        .summarizeTree(
          h.applyWriteHtml(rep.html, {
            targetNodeId: sid!,
            mode: "replace-children",
            html: "<div>Only</div>",
          }).html,
        )
        .split("\n").length,
    ).toBe(2);

    const { html, assignedIds } = h.ensureNodeIds(
      '<div style="display: flex; color: #111;"><button>Save</button></div>',
    );
    const [divId, btnId] = assignedIds;
    const styled = h.applyUpdateStyles(html, [divId!], {
      backgroundColor: "#fafafa",
      color: "#222",
    });
    expect(styled.updatedCount).toBe(1);
    expect(styled.html).toContain("background-color: #fafafa");
    expect(styled.html).toContain("color: #222");
    const txt = h.applySetTextContent(styled.html, btnId!, "Submit & Save");
    expect(txt).toContain("Submit &amp; Save");
    const ren = h.applyRenameNodes(txt, [{ nodeId: divId!, name: "CardContainer" }]);
    const info = h.getNodeInfo(ren.html, DesignArtboardId.make("art_1"), divId!);
    expect([info?.name, info?.childCount]).toEqual(["CardContainer", 1]);
    const dup = h.applyDuplicateNodes(ren.html, [btnId!]);
    expect(dup.duplicatedIds.length).toBe(1);
    expect(dup.duplicatedIds[0]).not.toBe(btnId);
    expect(h.applyDeleteNodes(dup.html, [dup.duplicatedIds[0]!]).deletedCount).toBe(1);
  });

  it("converts HTML to Tailwind/inline JSX and builds standalone documents", () => {
    const { html } = h.ensureNodeIds(
      '<div class="card" style="display: flex; flex-direction: column; padding: 16px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);"><img src="/a.png" alt="Logo"><span tabindex="0">Hi</span></div>',
    );
    const tw = h.htmlToJsx(html, {
      format: "tailwind",
      includeNodeIds: false,
      componentName: "HeroCard",
    });
    expect(tw).toContain("export function HeroCard()");
    expect(tw).toContain('className="card flex flex-col p-4 rounded-lg"');
    expect(tw).toContain('"boxShadow": "0 2px 4px rgba(0,0,0,0.1)"');
    expect(tw).toContain('<img src="/a.png" alt="Logo" />');
    expect(tw).toContain('tabIndex="0"');
    expect(tw).not.toContain("data-scuttle-node");
    const inline = h.htmlToJsx(html, { format: "inline-styles", includeNodeIds: true });
    expect(inline).toContain("data-scuttle-node=");
    expect(inline).toContain('"flexDirection": "column"');
    const doc = h.buildArtboardDocument(
      {
        name: "Test",
        width: 1440,
        height: 900,
        fitContent: false,
        background: "#f8fafc",
        html: "<main>Hello</main>",
        css: "main { color: var(--brand); }",
      },
      [{ name: "brand", value: "#0f172a", group: "color" }],
    );
    expect(doc).toContain("--brand: #0f172a;");
    expect(doc).toContain("background: #f8fafc;");
    expect(doc).toContain("<main>Hello</main>");
  });
});

describe("DesignCanvasService, HTTP routes, and MCP tools", () => {
  it("manages files, pages, tokens, auto side-by-side artboards, selection, routes, and MCP", async () => {
    const ctx = makeCtx("thread-1", "proj-1");
    await withTestLayer(async (svc, _bus, _db, events) => {
      const { file, defaultPage } = await run(svc.createFile({ name: "Dashboard Redesign" }));
      expect(defaultPage.name).toBe("Page 1");
      const page2 = await run(svc.createPage(file.id, { name: "Variants" }));
      expect(page2.orderIndex).toBe(1);

      const tokens = await run(
        svc.upsertTokens(file.id, {
          tokens: [
            { name: "surface", value: "#fff", group: "color" },
            { name: "ink", value: "#111", group: "color" },
          ],
        }),
      );
      expect(tokens.length).toBe(2);

      const mk = (name: string, width = 1440, height = 900) =>
        run(svc.createArtboard(file.id, { pageId: page2.id, name, width, height }));
      const [a1, a2, a3] = [await mk("A"), await mk("B"), await mk("C", 390, 844)];
      expect([a1.x, a2.x, a3.x]).toEqual([0, 1520, 3040]);

      const written = await run(
        svc.writeHtml(a1.id, {
          html: '<section data-name="Shell"><h1>Overview</h1></section>',
          css: "section { padding: 24px; }",
        }),
      );
      expect(written.artboard.working).toBe(true);
      expect(written.assignedIds.length).toBe(2);
      const sel = await run(
        svc.setSelection(file.id, {
          pageId: page2.id,
          artboardId: a1.id,
          nodeIds: [written.assignedIds[0]!],
        }),
      );
      expect(sel.nodeIds).toEqual([written.assignedIds[0]!]);
      expect((await run(svc.finishWorkingOnNodes([a1.id])))[0]?.working).toBe(false);

      expect((await run(svc.getGuide("workflow"))).instructions).toContain(
        "scuttle_design_list_comments",
      );
      expect((await run(svc.getGuide("unknown"))).instructions).toContain(
        "scuttle_design_finish_working_on_nodes",
      );
      const tree = await call(svc, ctx, "scuttle_design_get_tree_summary", { artboardId: a1.id });
      expect(Reflect.get(Object(tree), "summary")).toContain("<section>");
      expect(DESIGN_MCP_TOOLS.length).toBe(23);
      const rGet = await route(svc, "GET", "/api/design/files");
      const rJsx = await route(svc, "GET", `/api/design/artboards/${a1.id}/jsx?format=tailwind`);
      const rPatch = await route(svc, "PATCH", `/api/design/artboards/${a3.id}`, {
        fitContent: true,
      });
      const rDelA = await route(svc, "DELETE", `/api/design/artboards/${a3.id}`);
      const rDelF = await route(svc, "DELETE", `/api/design/files/${file.id}`);
      expect([rGet?.status, rJsx?.status, rPatch?.status, rDelA?.status, rDelF?.status]).toEqual([
        200, 200, 200, 204, 204,
      ]);
      const kinds = events.map((e) => e.kind);
      expect(kinds).toContain("design.file.upserted");
      expect(kinds).toContain("design.file.deleted");
      expect(kinds).toContain("design.artboard.upserted");
      expect(kinds).toContain("design.artboard.deleted");
      expect(kinds).toContain("design.selection.updated");
    });
  });
  it("binds files to threads, resolves newest file, enforces ownership, tracks presence, and manages comments", async () => {
    const [ctx1, ctx2, ctxOther] = [
      makeCtx("thread-a", "proj-a", "claude"),
      makeCtx("thread-b", "proj-a", "antigravity"),
      makeCtx("thread-c", "proj-b", "codex"),
    ];

    await withTestLayer(async (svc, bus, db, events) => {
      for (const [t, p] of [
        ["thread-a", "proj-a"],
        ["thread-b", "proj-a"],
        ["thread-c", "proj-b"],
      ] as const)
        seedThread(db, t, p);
      const pres = (tid: string) => run(svc.getPresence(ThreadId.make(tid)));
      const settle = (id: string, proj: string, status: C.Thread["status"]) =>
        bus.publishSync({ kind: "thread.upserted", thread: makeThread(id, proj, status) });
      const c1 = <T>(tool: string, args: Record<string, unknown> = {}) =>
        call<T>(svc, ctx1, tool, args);
      const c2 = <T>(tool: string, args: Record<string, unknown> = {}) =>
        call<T>(svc, ctx2, tool, args);
      const co = <T>(tool: string, args: Record<string, unknown> = {}) =>
        call<T>(svc, ctxOther, tool, args);
      const rj = <T>(m: string, p: string, b?: unknown) => routeJson<T>(svc, m, p, b);
      const d = (ctx: McpSessionContext, tool: string, args: Record<string, unknown>) =>
        expect(call(svc, ctx, tool, args)).rejects.toThrow("Access denied");

      const first = await c1<C.DesignFileDetail>("scuttle_design_create_file", { name: "First" });
      expect([first.file.threadId, first.file.projectId, first.comments]).toEqual([
        ThreadId.make("thread-a"),
        ProjectId.make("proj-a"),
        [],
      ]);
      const newest = await c1<C.DesignFileDetail>("scuttle_design_create_file", { name: "Newest" });
      await c2<C.DesignFileDetail>("scuttle_design_create_file", { name: "Other" });
      const otherProj = await co<C.DesignFileDetail>("scuttle_design_create_file", {
        name: "OtherProj",
      });

      expect((await c1<{ id: string }[]>("scuttle_design_list_files")).map((f) => f.id)).toEqual([
        newest.file.id,
        first.file.id,
      ]);
      expect((await c1<unknown[]>("scuttle_design_list_files", { scope: "project" })).length).toBe(
        3,
      );
      const rf = await rj<unknown[]>("GET", "/api/design/files?threadId=thread-a");
      expect([rf.status, rf.data.length]).toEqual([200, 2]);

      const art = await c1<{ id: DesignArtboardId; fileId: string }>(
        "scuttle_design_create_artboard",
        { name: "Main", width: 1280, height: 800 },
      );
      expect([art.fileId, (await pres("thread-a"))?.label]).toEqual([newest.file.id, "Claude"]);
      const wr = await c1<{ assignedIds: string[] }>("scuttle_design_write_html", {
        artboardId: art.id,
        html: "<main><h1>Hi</h1></main>",
      });
      expect((await pres("thread-a"))?.nodeId).toBe(wr.assignedIds[0]);

      const pr = await rj<C.DesignPresence | null>("GET", "/api/design/presence?threadId=thread-a");
      expect([pr.status, pr.data?.label]).toEqual([200, "Claude"]);
      expect((await route(svc, "GET", "/api/design/presence"))?.status).toBe(400);

      await c1("scuttle_design_finish_working_on_nodes", { artboardIds: [art.id] });
      expect(await pres("thread-a")).toBeNull();
      await c1("scuttle_design_set_text_content", {
        artboardId: art.id,
        nodeId: wr.assignedIds[1]!,
        text: "Updated",
      });
      expect(await pres("thread-a")).not.toBeNull();
      settle("thread-a", "proj-a", { kind: "idle" });
      expect(await pres("thread-a")).toBeNull();

      await c2("scuttle_design_create_artboard", { name: "Gemini Board" });
      expect((await pres("thread-b"))?.label).toBe("Gemini");
      settle("thread-b", "proj-a", { kind: "error", message: "boom" });
      expect(await pres("thread-b")).toBeNull();

      const otherArt = await co<{ id: DesignArtboardId }>("scuttle_design_create_artboard", {
        fileId: otherProj.file.id,
        name: "Secret",
      });
      expect((await pres("thread-c"))?.label).toBe("Codex");
      await d(ctx1, "scuttle_design_get_basic_info", { fileId: otherProj.file.id });
      await d(ctx1, "scuttle_design_write_html", { artboardId: otherArt.id, html: "<p>Nope</p>" });

      const cRes = await rj<C.DesignComment>(
        "POST",
        `/api/design/files/${newest.file.id}/comments`,
        {
          artboardId: art.id,
          nodeId: wr.assignedIds[0],
          x: 120,
          y: 240,
          body: "Make header taller",
        },
      );
      expect([cRes.status, cRes.data.state.kind]).toEqual([201, "open"]);
      expect(
        (await c1<{ openCommentCount: number }>("scuttle_design_get_basic_info")).openCommentCount,
      ).toBe(1);
      expect((await c1<C.DesignComment[]>("scuttle_design_list_comments")).length).toBe(1);
      await d(ctxOther, "scuttle_design_resolve_comment", { commentId: cRes.data.id });

      const resC = await c1<C.DesignComment>("scuttle_design_resolve_comment", {
        commentId: cRes.data.id,
      });
      expect(resC.state.kind).toBe("resolved");
      expect((await c1<C.DesignComment[]>("scuttle_design_list_comments")).length).toBe(0);
      const allC = await rj<C.DesignComment[]>(
        "GET",
        `/api/design/files/${newest.file.id}/comments?includeResolved=true`,
      );
      expect(allC.data.length).toBe(1);

      const patched = await rj<C.DesignComment>("PATCH", `/api/design/comments/${cRes.data.id}`, {
        body: "Updated",
        resolved: false,
      });
      expect(patched.status).toBe(200);
      expect(patched.data.body).toBe("Updated");
      expect(patched.data.state.kind).toBe("open");
      expect((await run(svc.getFileDetail(newest.file.id))).comments?.length).toBe(1);
      expect((await route(svc, "DELETE", `/api/design/comments/${cRes.data.id}`))?.status).toBe(
        204,
      );

      const evKinds = events.map((e) => e.kind);
      expect(evKinds).toContain("design.presence.updated");
      expect(evKinds).toContain("design.presence.cleared");
      expect(evKinds).toContain("design.comment.upserted");
      expect(evKinds).toContain("design.comment.deleted");
    });
  });
  const itWithChromium = findChromiumExecutable() !== null ? it : it.skip;
  itWithChromium(
    "renders real Chromium screenshots, 2x PNG exports, and computed styles",
    async () => {
      await withTestLayer(async (svc) => {
        const { file } = await run(svc.createFile({ name: "Chromium Render Check" }));
        await run(
          svc.upsertTokens(file.id, { tokens: [{ name: "accent", value: "rgb(37, 99, 235)" }] }),
        );
        const art = await run(
          svc.createArtboard(file.id, {
            name: "Hero",
            width: 800,
            height: 400,
            background: "#fff",
          }),
        );
        const { assignedIds } = await run(
          svc.writeHtml(art.id, {
            html: '<div style="padding:32px;display:flex;gap:16px;"><h1 style="font-size:28px;color:var(--accent);">Scuttle</h1></div>',
          }),
        );
        const [rootId, h1Id] = assignedIds;
        const shot = await run(svc.getScreenshot(art.id, { scale: 1 }));
        expect([shot.mimeType, shot.bytes[0], shot.bytes[1], shot.width, shot.height]).toEqual([
          "image/png",
          0x89,
          0x50,
          800,
          400,
        ]);
        const shotRoute = await route(
          svc,
          "GET",
          `/api/design/artboards/${art.id}/screenshot?scale=1`,
        );
        expect([shotRoute?.status, shotRoute?.headers.get("content-type")]).toEqual([
          200,
          "image/png",
        ]);
        const exported = await run(svc.exportArtboard(art.id, { scale: 2 }));
        expect([exported.scale, NodeFS.existsSync(exported.filePath!)]).toEqual([2, true]);
        const styles = await run(svc.getComputedStyles(art.id, [rootId!, h1Id!]));
        const byId = Object.fromEntries(styles.map((s) => [s.nodeId, s]));
        expect([
          styles.length,
          byId[h1Id!]?.styles.fontSize,
          byId[h1Id!]?.styles.color,
          byId[rootId!]?.styles.display,
          byId[rootId!]?.rect.width,
        ]).toEqual([2, "28px", "rgb(37, 99, 235)", "flex", 800]);
      });
    },
    30_000,
  );
});
