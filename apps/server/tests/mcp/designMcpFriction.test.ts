import { describe, expect, it } from "bun:test";
import type * as C from "@scuttle/contracts";
import type { DesignArtboardId } from "@scuttle/shared/ids";
import { findChromiumExecutable } from "../../src/services/browser/findChromium.ts";
import {
  call,
  type DesignSvc,
  makeCtx,
  run,
  seedThread,
  withTestLayer as withLayer,
} from "../services/design/designTestLayer.ts";
import { CHROMIUM_TEST_TIMEOUT_MS } from "../support/chromium.ts";

const ctx = makeCtx("thread-1", "proj-1");

const withTestLayer = (fn: (svc: DesignSvc) => Promise<void>) =>
  withLayer(async (svc, _bus, db) => {
    seedThread(db, "thread-1", "proj-1");
    await fn(svc);
  });

const makeBoard = async (svc: DesignSvc, html: string, size = { width: 320, height: 900 }) => {
  await call(svc, ctx, "scuttle_design_create_file", { name: "Board" });
  const { id } = await call<C.DesignArtboard>(svc, ctx, "scuttle_design_create_artboard", {
    name: "Board",
    ...size,
  });
  const { assignedIds } = await call<{ assignedIds: string[] }>(
    svc,
    ctx,
    "scuttle_design_write_html",
    { artboardId: id, html },
  );
  return { id, assignedIds };
};

const workingOf = async (svc: DesignSvc, id: DesignArtboardId) =>
  (await run(svc.getArtboard(id))).working;

describe("design MCP guide", () => {
  it("rejects an unknown topic and lists the real ones", async () => {
    await withTestLayer(async (svc) => {
      await expect(call(svc, ctx, "scuttle_design_get_guide", { topic: "tokens" })).rejects.toThrow(
        'Unknown guide topic "tokens". Available topics: workflow',
      );
    });
  });

  it("names only tools that exist", async () => {
    const { SCUTTLE_MCP_TOOL_NAMES } = await import("../../src/mcp/mcpToolDefs.ts");
    await withTestLayer(async (svc) => {
      const { instructions } = await run(svc.getGuide());
      const named = instructions.match(/scuttle_design_\w+/g) ?? [];
      expect(named.filter((name) => !SCUTTLE_MCP_TOOL_NAMES.includes(name))).toEqual([]);
      expect(named.length).toBeGreaterThan(8);
    });
  });
});

describe("design MCP node errors", () => {
  const cases: ReadonlyArray<readonly [string, (known: string) => Record<string, unknown>]> = [
    ["scuttle_design_delete_nodes", (k) => ({ nodeIds: [k, "n_gone"] })],
    ["scuttle_design_duplicate_nodes", (k) => ({ nodeIds: [k, "n_gone"] })],
    ["scuttle_design_update_styles", (k) => ({ nodeIds: [k, "n_gone"], styles: { color: "red" } })],
    [
      "scuttle_design_rename_nodes",
      (k) => ({
        updates: [
          { nodeId: k, name: "A" },
          { nodeId: "n_gone", name: "B" },
        ],
      }),
    ],
    ["scuttle_design_get_screenshot", () => ({ nodeId: "n_gone" })],
    ["scuttle_design_export", () => ({ nodeId: "n_gone" })],
    ["scuttle_design_get_computed_styles", (k) => ({ nodeIds: [k, "n_gone"] })],
  ];

  for (const [tool, args] of cases) {
    it(`${tool} names a missing node and changes nothing`, async () => {
      await withTestLayer(async (svc) => {
        const { id, assignedIds } = await makeBoard(svc, "<p>Hi</p>");
        const before = (await run(svc.getArtboard(id))).html;
        await expect(
          call(svc, ctx, tool, { artboardId: id, ...args(assignedIds[0]!) }),
        ).rejects.toThrow("Nodes not found in this artboard: n_gone");
        expect((await run(svc.getArtboard(id))).html).toBe(before);
      });
    });
  }
});

describe("design MCP artboards", () => {
  it("updates size, fitContent, and CSS after creation", async () => {
    await withTestLayer(async (svc) => {
      const { id } = await makeBoard(svc, "<p>Hi</p>");
      const updated = await call<Record<string, unknown>>(
        svc,
        ctx,
        "scuttle_design_update_artboard",
        { artboardId: id, width: 480, fitContent: true, css: "p{color:red}" },
      );
      expect(updated).toMatchObject({ id, width: 480, fitContent: true });
      expect(updated).not.toHaveProperty("html");
      expect((await run(svc.getArtboard(id))).css).toBe("p{color:red}");
    });
  });

  it("refuses to update an artboard in another project", async () => {
    await withTestLayer(async (svc) => {
      const { id } = await makeBoard(svc, "<p>Hi</p>");
      await expect(
        call(svc, makeCtx("thread-2", "proj-2"), "scuttle_design_update_artboard", {
          artboardId: id,
          name: "Mine",
        }),
      ).rejects.toThrow("Access denied");
    });
  });

  it("returns the node tree instead of echoing the HTML when created with content", async () => {
    await withTestLayer(async (svc) => {
      await call(svc, ctx, "scuttle_design_create_file", { name: "Board" });
      const created = await call<Record<string, unknown>>(
        svc,
        ctx,
        "scuttle_design_create_artboard",
        { name: "Board", html: '<main class="app">Hi</main>' },
      );
      expect(created).not.toHaveProperty("html");
      expect(created.tree).toContain('<main.app> ("Hi")');
    });
  });

  it("replaces the stylesheet when a root replace gives new CSS", async () => {
    await withTestLayer(async (svc) => {
      const { id } = await makeBoard(svc, "<p>Hi</p>");
      const write = (mode: string, css: string) =>
        call(svc, ctx, "scuttle_design_write_html", { artboardId: id, html: "<p/>", mode, css });
      await write("insert-children", "a{}");
      await write("insert-children", "b{}");
      expect((await run(svc.getArtboard(id))).css).toBe("a{}\nb{}");
      await write("replace-children", "c{}");
      expect((await run(svc.getArtboard(id))).css).toBe("c{}");
    });
  });

  it("returns the artboard CSS with the JSX", async () => {
    await withTestLayer(async (svc) => {
      const { id } = await makeBoard(svc, '<p class="a">Hi</p>');
      await call(svc, ctx, "scuttle_design_update_artboard", { artboardId: id, css: ".a{}" });
      const jsx = await call(svc, ctx, "scuttle_design_get_jsx", { artboardId: id });
      expect(jsx).toMatchObject({ css: ".a{}" });
    });
  });

  it("clears this thread's working artboards when finish gets no ids", async () => {
    await withTestLayer(async (svc) => {
      const { id } = await makeBoard(svc, "<p>Hi</p>");
      expect(await workingOf(svc, id)).toBe(true);
      const other = makeCtx("thread-2", "proj-1");
      expect(await call(svc, other, "scuttle_design_finish_working_on_nodes")).toEqual({
        cleared: [],
      });
      expect(await workingOf(svc, id)).toBe(true);
      expect(await call(svc, ctx, "scuttle_design_finish_working_on_nodes")).toEqual({
        cleared: [id],
      });
      expect(await workingOf(svc, id)).toBe(false);
    });
  });
});

const itWithChromium = findChromiumExecutable() !== null ? it : it.skip;

describe("design MCP rendering", () => {
  const box = '<div style="width:100px;height:50px"></div>';
  const shoot = (svc: DesignSvc, args: Record<string, unknown>) =>
    call<{ width: number; height: number }>(svc, ctx, "scuttle_design_get_screenshot", args);

  itWithChromium(
    "renders a node at exactly the requested scale and reports PNG pixels",
    async () => {
      await withTestLayer(async (svc) => {
        const { id, assignedIds } = await makeBoard(svc, box);
        const nodeId = assignedIds[0]!;
        expect(await shoot(svc, { artboardId: id, nodeId, scale: 2 })).toMatchObject({
          width: 200,
          height: 100,
        });
        expect(await shoot(svc, { artboardId: id, scale: 0.5 })).toMatchObject({
          width: 160,
          height: 450,
        });
      });
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );

  itWithChromium(
    "shrinks and grows a fitContent artboard to its content",
    async () => {
      await withTestLayer(async (svc) => {
        const { id, assignedIds } = await makeBoard(svc, box);
        await call(svc, ctx, "scuttle_design_update_artboard", {
          artboardId: id,
          fitContent: true,
        });
        expect(await shoot(svc, { artboardId: id })).toMatchObject({ width: 320, height: 50 });
        await call(svc, ctx, "scuttle_design_update_styles", {
          artboardId: id,
          nodeIds: assignedIds,
          styles: { height: "1200px" },
        });
        expect(await shoot(svc, { artboardId: id })).toMatchObject({ width: 320, height: 1200 });
      });
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );
});
