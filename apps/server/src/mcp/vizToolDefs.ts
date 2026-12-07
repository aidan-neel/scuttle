import type { McpToolDefinition } from "./mcpToolDefs.ts";
import { arr, keyProp, labelProp, obj, str } from "./toolSchema.ts";

const bodyProp = str(4000);

const toneProp = {
  type: "string",
  enum: ["neutral", "primary", "success", "warning", "danger"],
  description: "Semantic tone synced to all Scuttle themes. Never hardcode hex colors.",
};

const filterKeyProp = {
  ...keyProp,
  description: "Shared filter dimension wired to table filterTags or filterColumn.",
};

const VIZ_BLOCKS_SCHEMA = arr(
  {
    oneOf: [
      obj(
        {
          kind: { const: "kpis" },
          items: arr(
            obj(
              {
                id: keyProp,
                label: labelProp,
                value: { type: ["number", "string"] },
                delta: labelProp,
                tone: toneProp,
                note: labelProp,
                sparkline: arr({ type: "number" }, 120),
                filterKey: filterKeyProp,
                filterValue: labelProp,
              },
              ["label", "value"],
            ),
            12,
          ),
        },
        ["kind", "items"],
      ),
      obj(
        {
          kind: { const: "chart" },
          title: labelProp,
          subtitle: labelProp,
          chartType: {
            type: "string",
            enum: ["bar", "horizontal-bar", "stacked-bar", "line", "area", "donut"],
          },
          unit: str(24),
          categories: arr(labelProp, 500),
          series: arr(
            obj(
              {
                id: keyProp,
                label: labelProp,
                tone: toneProp,
                values: arr({ type: "number" }, 500),
              },
              ["id", "label", "values"],
            ),
            12,
          ),
          filterKey: filterKeyProp,
          height: { type: "number", minimum: 120, maximum: 640 },
        },
        ["kind", "chartType", "series"],
      ),
      obj(
        {
          kind: { const: "table" },
          title: labelProp,
          searchable: { type: "boolean" },
          filterColumn: filterKeyProp,
          columns: arr(
            obj(
              {
                key: keyProp,
                label: labelProp,
                align: { type: "string", enum: ["left", "right"] },
                kind: { type: "string", enum: ["text", "number", "badge", "bar", "code"] },
              },
              ["key", "label"],
            ),
            16,
          ),
          rows: arr(
            obj(
              {
                id: keyProp,
                cells: { type: "object", additionalProperties: { type: ["number", "string"] } },
                tone: toneProp,
                filterTags: { type: "object", additionalProperties: labelProp },
                detail: bodyProp,
              },
              ["id", "cells"],
            ),
            1000,
          ),
        },
        ["kind", "columns", "rows"],
      ),
      obj(
        {
          kind: { const: "comparison" },
          title: labelProp,
          columns: arr(labelProp, 6),
          items: arr(
            obj(
              {
                id: keyProp,
                title: labelProp,
                subtitle: labelProp,
                status: labelProp,
                tone: toneProp,
                metric: labelProp,
                detail: bodyProp,
                group: labelProp,
              },
              ["id", "title", "status"],
            ),
            200,
          ),
        },
        ["kind", "items"],
      ),
      obj(
        {
          kind: { const: "flow" },
          title: labelProp,
          direction: { type: "string", enum: ["horizontal", "vertical"] },
          nodes: arr(
            obj(
              {
                id: keyProp,
                label: labelProp,
                sublabel: labelProp,
                tone: toneProp,
                badge: str(40),
                detail: bodyProp,
                group: labelProp,
              },
              ["id", "label"],
            ),
            80,
          ),
          edges: arr(
            obj({ from: keyProp, to: keyProp, label: str(60), dashed: { type: "boolean" } }, [
              "from",
              "to",
            ]),
            200,
          ),
        },
        ["kind", "nodes", "edges"],
      ),
      obj({ kind: { const: "callout" }, tone: toneProp, title: labelProp, body: bodyProp }, [
        "kind",
        "body",
      ]),
    ],
  },
  24,
);

const VIZ_SPEC_PROPERTIES = {
  mode: {
    type: "string",
    enum: ["structured", "sandbox"],
    description:
      "Always prefer 'structured'. Use 'sandbox' only for custom simulations or canvases structured blocks cannot express.",
  },
  title: { ...labelProp, description: "Short, clear title." },
  subtitle: { ...labelProp, description: "Optional crisp context line." },
  takeaway: { ...str(400), description: "1-2 concise sentences stating the key insight." },
  tabs: {
    ...arr(
      obj({ id: keyProp, label: labelProp, badge: str(40), blocks: VIZ_BLOCKS_SCHEMA }, [
        "id",
        "label",
        "blocks",
      ]),
      8,
    ),
    description: "Split multi-view visuals into tabs rather than long vertical walls.",
  },
  blocks: VIZ_BLOCKS_SCHEMA,
  html: {
    ...str(200000, 1),
    description: "Required only for mode='sandbox'. Never hardcode dark/light hex backgrounds.",
  },
  height: { type: "number", minimum: 80, maximum: 1600 },
};

const VIZ_GUIDANCE = [
  "Prefer mode: 'structured' over mode: 'sandbox' for crisp, theme-synced native UI.",
  "Use semantic tones ('neutral', 'primary', 'success', 'warning', 'danger') so obsidian, nord, espresso, daylight, and paper themes all render natively—never hardcode hex colors.",
  "Keep labels scannable, lead with a 1-2 line takeaway, use sparklines on KPIs, bar columns in tables, detail fields for click-to-expand context, and tabs for multi-view layouts.",
  "Wire filterKey/filterValue on KPIs and filterKey on charts to matching table filterTags or filterColumn for instant click-to-filter interactivity.",
].join(" ");

export const VIZ_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_viz_render",
    title: "Render Scuttle Visualization",
    description: `Render a native, theme-synced, interactive visualization directly in Scuttle. ${VIZ_GUIDANCE}`,
    inputSchema: obj(VIZ_SPEC_PROPERTIES, ["mode", "title"]),
  },
  {
    name: "scuttle_viz_update",
    title: "Update Scuttle Visualization",
    description: `Live-update an existing visualization by vizId with an updated title or spec. ${VIZ_GUIDANCE}`,
    inputSchema: obj(
      {
        vizId: { ...str(undefined, 1), description: "Visualization ID from scuttle_viz_render." },
        title: { ...labelProp, description: "Optional replacement title." },
        spec: obj(VIZ_SPEC_PROPERTIES, ["mode", "title"], "Optional replacement ScuttleVizSpec."),
      },
      ["vizId"],
    ),
  },
];
