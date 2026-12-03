import { omitUndefined } from "@scuttle/shared/object";
import type {
  DesignArtboard,
  DesignNodeInfo,
  DesignToken,
  DesignWriteMode,
} from "@scuttle/contracts";
import type { DesignArtboardId } from "@scuttle/shared/ids";
import {
  type ElementNode,
  escapeText,
  findNode,
  type HtmlNode,
  parseHtml,
  parseInlineStyles,
  serializeNodes,
  visitElements,
  VOID_TAGS,
} from "./designHtmlTree.ts";

const makeNodeId = (): string => `n_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
const toKebab = (p: string): string =>
  p.startsWith("--")
    ? p
    : p
        .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
        .replace(/\s+/g, "-")
        .toLowerCase();
const assignIds = (nodes: HtmlNode[]): string[] => {
  const assigned: string[] = [];
  visitElements(nodes, (el) => {
    if (!el.attrs["data-scuttle-node"]) {
      const id = makeNodeId();
      el.attrs["data-scuttle-node"] = id;
      assigned.push(id);
    }
  });
  return assigned;
};

export const ensureNodeIds = (
  html: string,
): { readonly html: string; readonly assignedIds: ReadonlyArray<string> } => {
  const nodes = parseHtml(html);
  const assignedIds = assignIds(nodes);
  return { html: serializeNodes(nodes), assignedIds };
};

export const assertNodesExist = (html: string, nodeIds: ReadonlyArray<string>): void => {
  const known = new Set<string>();
  visitElements(parseHtml(html), (el) => known.add(el.attrs["data-scuttle-node"] ?? ""));
  const missing = nodeIds.filter((id) => !known.has(id));
  if (missing.length > 0) {
    throw new Error(
      `Nodes not found in this artboard: ${missing.join(", ")}. Nothing was changed. Call scuttle_design_get_tree_summary for current node IDs.`,
    );
  }
};

export const applyWriteHtml = (
  existingHtml: string,
  input: {
    readonly targetNodeId?: string | undefined;
    readonly mode?: DesignWriteMode | undefined;
    readonly html: string;
  },
): {
  readonly html: string;
  readonly assignedIds: ReadonlyArray<string>;
  readonly tree: string;
} => {
  const mode = input.mode ?? "insert-children";
  const incoming = parseHtml(input.html);
  const assignedIds = assignIds(incoming);
  const tree = summarizeNodes(incoming);
  const root = parseHtml(existingHtml);
  if (!input.targetNodeId) {
    if (mode === "replace-children" || mode === "replace-node") {
      return { html: serializeNodes(incoming), assignedIds, tree };
    }
    return {
      html: serializeNodes(
        mode === "prepend-children" ? [...incoming, ...root] : [...root, ...incoming],
      ),
      assignedIds,
      tree,
    };
  }
  const found = findNode(root, input.targetNodeId);
  if (!found) throw new Error(`Target node "${input.targetNodeId}" was not found.`);
  if (mode === "replace-node") found.list.splice(found.index, 1, ...incoming);
  else if (VOID_TAGS.has(found.node.tag))
    throw new Error(`Cannot modify children of <${found.node.tag}>.`);
  else if (mode === "replace-children") found.node.children = incoming;
  else if (mode === "prepend-children") found.node.children = [...incoming, ...found.node.children];
  else found.node.children.push(...incoming);
  return { html: serializeNodes(root), assignedIds, tree };
};

export const applyUpdateStyles = (
  html: string,
  nodeIds: ReadonlyArray<string>,
  styles: Readonly<Record<string, string>>,
): { readonly html: string; readonly updatedCount: number } => {
  const targetSet = new Set(nodeIds);
  const nodes = parseHtml(html);
  let updatedCount = 0;
  visitElements(nodes, (el) => {
    const id = el.attrs["data-scuttle-node"];
    if (!id || !targetSet.has(id)) return;
    const merged = parseInlineStyles(el.attrs.style);
    for (const [rawKey, rawVal] of Object.entries(styles)) {
      const k = toKebab(rawKey.trim());
      if (rawVal.trim().length === 0) delete merged[k];
      else merged[k] = rawVal.trim();
    }
    const serialized = Object.entries(merged)
      .map(([k, v]) => `${k}: ${v}`)
      .join("; ");
    if (serialized.length > 0) el.attrs.style = serialized;
    else delete el.attrs.style;
    updatedCount += 1;
  });
  return { html: serializeNodes(nodes), updatedCount };
};

export const applySetTextContent = (html: string, nodeId: string, text: string): string => {
  const nodes = parseHtml(html);
  const found = findNode(nodes, nodeId);
  if (!found) throw new Error(`Node "${nodeId}" was not found.`);
  found.node.children = [{ kind: "text", text: escapeText(text) }];
  return serializeNodes(nodes);
};

export const applyDeleteNodes = (
  html: string,
  nodeIds: ReadonlyArray<string>,
): { readonly html: string; readonly deletedCount: number } => {
  const targetSet = new Set(nodeIds);
  let deletedCount = 0;
  const filterList = (list: HtmlNode[]): HtmlNode[] =>
    list.flatMap<HtmlNode>((node) => {
      if (node.kind !== "element") return [node];
      if (node.attrs["data-scuttle-node"] && targetSet.has(node.attrs["data-scuttle-node"])) {
        deletedCount += 1;
        return [];
      }
      node.children = filterList(node.children);
      return [node];
    });
  return { html: serializeNodes(filterList(parseHtml(html))), deletedCount };
};

const cloneFresh = (node: HtmlNode): HtmlNode =>
  node.kind !== "element"
    ? { ...node }
    : {
        ...node,
        attrs: { ...node.attrs, "data-scuttle-node": makeNodeId() },
        children: node.children.map(cloneFresh),
      };

export const applyDuplicateNodes = (
  html: string,
  nodeIds: ReadonlyArray<string>,
): { readonly html: string; readonly duplicatedIds: ReadonlyArray<string> } => {
  const targetSet = new Set(nodeIds);
  const duplicatedIds: string[] = [];
  const dupList = (list: HtmlNode[]): HtmlNode[] =>
    list.flatMap<HtmlNode>((node) => {
      if (node.kind !== "element") return [node];
      node.children = dupList(node.children);
      const id = node.attrs["data-scuttle-node"];
      if (!id || !targetSet.has(id)) return [node];
      const cloned = cloneFresh(node);
      if (cloned.kind === "element" && cloned.attrs["data-scuttle-node"])
        duplicatedIds.push(cloned.attrs["data-scuttle-node"]);
      return [node, cloned];
    });
  return { html: serializeNodes(dupList(parseHtml(html))), duplicatedIds };
};

export const applyRenameNodes = (
  html: string,
  updates: ReadonlyArray<{ readonly nodeId: string; readonly name: string }>,
): { readonly html: string; readonly updatedCount: number } => {
  const map = new Map(updates.map((u) => [u.nodeId, u.name]));
  const nodes = parseHtml(html);
  let updatedCount = 0;
  visitElements(nodes, (el) => {
    const id = el.attrs["data-scuttle-node"];
    if (!id || !map.has(id)) return;
    const next = map.get(id)!.trim();
    if (next) el.attrs["data-name"] = next;
    else delete el.attrs["data-name"];
    updatedCount += 1;
  });
  return { html: serializeNodes(nodes), updatedCount };
};

const collectText = (el: ElementNode): string =>
  el.children
    .map((c) => (c.kind === "text" ? c.text : c.kind === "element" ? ` ${collectText(c)}` : ""))
    .join("")
    .replace(/\s+/g, " ")
    .trim();

const summarizeNodes = (nodes: ReadonlyArray<HtmlNode>, maxDepth?: number): string => {
  const lines: string[] = [];
  const walk = (list: ReadonlyArray<HtmlNode>, depth: number): void => {
    if (maxDepth !== undefined && depth > maxDepth) return;
    for (const node of list) {
      if (node.kind !== "element") continue;
      const id = node.attrs["data-scuttle-node"] ?? "no-id";
      const classes = (node.attrs.class ?? "").split(/\s+/).filter(Boolean);
      const namePart = node.attrs["data-name"] ? ` "${node.attrs["data-name"]}"` : "";
      const direct = node.children
        .map((c) => (c.kind === "text" ? c.text.replace(/\s+/g, " ").trim() : ""))
        .filter(Boolean)
        .join(" ");
      const preview = direct
        ? ` ("${direct.length > 48 ? `${direct.slice(0, 45)}...` : direct}")`
        : "";
      const tag = [node.tag, ...classes].join(".");
      lines.push(`${"  ".repeat(depth)}[${id}] <${tag}>${namePart}${preview}`);
      walk(node.children, depth + 1);
    }
  };
  walk(nodes, 0);
  return lines.join("\n");
};

export const summarizeTree = (html: string, maxDepth?: number): string =>
  summarizeNodes(parseHtml(html), maxDepth);

export const getNodeInfo = (
  html: string,
  artboardId: DesignArtboardId,
  nodeId: string,
): DesignNodeInfo | null => {
  const found = findNode(parseHtml(html), nodeId);
  if (!found) return null;
  const el = found.node;
  const name = el.attrs["data-name"];
  const text = collectText(el);
  return {
    nodeId,
    artboardId,
    tag: el.tag,
    ...omitUndefined({ name: name || undefined, text: text || undefined }),
    classes: (el.attrs.class ?? "").split(/\s+/).filter(Boolean),
    inlineStyles: parseInlineStyles(el.attrs.style),
    childCount: el.children.filter((c) => c.kind === "element").length,
    html: serializeNodes([el]),
  };
};

const buildDocCss = (
  artboard: Pick<DesignArtboard, "height" | "fitContent" | "background" | "css">,
  tokens: ReadonlyArray<DesignToken>,
) => {
  const vars = tokens
    .map((t) => `${t.name.startsWith("--") ? t.name : `--${t.name}`}: ${t.value};`)
    .join(" ");
  const h = artboard.fitContent ? "" : `height: ${artboard.height}px;`;
  return `${vars ? `:root { ${vars} }\n` : ""}*,*::before,*::after{box-sizing:border-box}html,body{margin:0;padding:0;width:100%;${h}}body{background: ${artboard.background}; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}\n${artboard.css}`;
};

export const buildArtboardDocument = (
  artboard: Pick<
    DesignArtboard,
    "name" | "width" | "height" | "fitContent" | "background" | "html" | "css"
  >,
  tokens: ReadonlyArray<DesignToken>,
): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escapeText(artboard.name)}</title><style>\n${buildDocCss(artboard, tokens)}\n</style></head><body>\n${artboard.html}\n</body></html>`;
