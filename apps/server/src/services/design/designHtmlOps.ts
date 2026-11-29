import type {
  DesignArtboard,
  DesignJsxFormat,
  DesignNodeInfo,
  DesignToken,
  DesignWriteMode,
} from "@scuttle/contracts";
import type { DesignArtboardId } from "@scuttle/shared/ids";

interface ElementNode {
  readonly kind: "element";
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
  selfClosing: boolean;
}
type HtmlNode =
  | ElementNode
  | { readonly kind: "text"; text: string }
  | { readonly kind: "comment"; text: string };

const VOID_TAGS = new Set(
  "area,base,br,col,embed,hr,img,input,link,meta,param,source,track,wbr".split(","),
);
const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title"]);
const parsePairs = (spec: string): Record<string, string> =>
  Object.fromEntries(spec.split(",").map((pair) => pair.split(":") as [string, string]));

const JSX_ATTR_MAP = parsePairs(
  "class:className,for:htmlFor,tabindex:tabIndex,readonly:readOnly,maxlength:maxLength,minlength:minLength,colspan:colSpan,rowspan:rowSpan,crossorigin:crossOrigin,autocomplete:autoComplete,autofocus:autoFocus,contenteditable:contentEditable,spellcheck:spellCheck,srcset:srcSet,viewbox:viewBox,stroke-width:strokeWidth,stroke-linecap:strokeLinecap,stroke-linejoin:strokeLinejoin,stroke-dasharray:strokeDasharray,stroke-dashoffset:strokeDashoffset,fill-rule:fillRule,clip-rule:clipRule,clip-path:clipPath",
);
const EXACT_TW: Readonly<Record<string, Record<string, string>>> = Object.fromEntries(
  "display=block:block,inline-block:inline-block,inline:inline,flex:flex,inline-flex:inline-flex,grid:grid,none:hidden;position=static:static,relative:relative,absolute:absolute,fixed:fixed,sticky:sticky;flex-direction=row:flex-row,row-reverse:flex-row-reverse,column:flex-col,column-reverse:flex-col-reverse;flex-wrap=wrap:flex-wrap,nowrap:flex-nowrap;align-items=flex-start:items-start,start:items-start,center:items-center,flex-end:items-end,end:items-end,stretch:items-stretch,baseline:items-baseline;justify-content=flex-start:justify-start,start:justify-start,center:justify-center,flex-end:justify-end,end:justify-end,space-between:justify-between,space-around:justify-around,space-evenly:justify-evenly;text-align=left:text-left,center:text-center,right:text-right;font-weight=400:font-normal,normal:font-normal,500:font-medium,600:font-semibold,700:font-bold,bold:font-bold;overflow=hidden:overflow-hidden,auto:overflow-auto,scroll:overflow-scroll;cursor=pointer:cursor-pointer,default:cursor-default"
    .split(";")
    .map((entry) => {
      const eq = entry.indexOf("=");
      return [entry.slice(0, eq), parsePairs(entry.slice(eq + 1))];
    }),
);
const TW_SPACE = parsePairs(
  "0:0,0px:0,4px:1,8px:2,12px:3,16px:4,20px:5,24px:6,32px:8,40px:10,48px:12,64px:16",
);
const TW_SPACE_PREFIX = parsePairs(
  "padding:p,padding-top:pt,padding-right:pr,padding-bottom:pb,padding-left:pl,margin:m,margin-top:mt,margin-right:mr,margin-bottom:mb,margin-left:ml,gap:gap",
);
const TW_RADII = parsePairs(
  "0:rounded-none,0px:rounded-none,4px:rounded,6px:rounded-md,8px:rounded-lg,12px:rounded-xl,16px:rounded-2xl,9999px:rounded-full,50%:rounded-full",
);

const makeNodeId = (): string => `n_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
const escapeAttr = (v: string): string =>
  v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const escapeText = (v: string): string =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ENTITIES = parsePairs('&quot;:",&amp;:&,&lt;:<,&gt;:>');
const decodeAttr = (v: string): string =>
  v.replace(/&#39;/g, "'").replace(/&(quot|lt|gt|amp);/g, (m) => ENTITIES[m] ?? m);
const toKebab = (p: string): string =>
  p.startsWith("--")
    ? p
    : p
        .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
        .replace(/\s+/g, "-")
        .toLowerCase();
const toCamel = (p: string): string =>
  p.startsWith("--") ? p : p.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());

const parseAttributes = (raw: string): Record<string, string> => {
  const attrs: Record<string, string> = {};
  for (const m of raw.matchAll(
    /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+)))?/g,
  )) {
    attrs[m[1]!.toLowerCase()] = decodeAttr(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
};

const parseHtml = (html: string): HtmlNode[] => {
  const root: ElementNode = {
    kind: "element",
    tag: "__root__",
    attrs: {},
    children: [],
    selfClosing: false,
  };
  const stack: ElementNode[] = [root];
  const tagRe =
    /<!--([\s\S]*?)-->|<\/([a-zA-Z][a-zA-Z0-9:-]*)\s*>|<([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let lastIndex = 0;

  while (true) {
    tagRe.lastIndex = lastIndex;
    const m = tagRe.exec(html);
    if (!m) break;
    if (m.index > lastIndex)
      stack.at(-1)!.children.push({ kind: "text", text: html.slice(lastIndex, m.index) });
    lastIndex = tagRe.lastIndex;
    if (m[1] !== undefined) {
      stack.at(-1)!.children.push({ kind: "comment", text: m[1] });
    } else if (m[2] !== undefined) {
      const closeTag = m[2].toLowerCase();
      for (let s = stack.length - 1; s >= 1; s -= 1) {
        if (stack[s]!.tag === closeTag) {
          stack.length = s;
          break;
        }
      }
    } else if (m[3] !== undefined) {
      const tag = m[3].toLowerCase();
      const rawAttrs = m[4] ?? "";
      const explicitSelfClose = /\/\s*$/.test(rawAttrs);
      const selfClosing = explicitSelfClose || VOID_TAGS.has(tag);
      const node: ElementNode = {
        kind: "element",
        tag,
        attrs: parseAttributes(explicitSelfClose ? rawAttrs.replace(/\/\s*$/, "") : rawAttrs),
        children: [],
        selfClosing,
      };
      stack.at(-1)!.children.push(node);
      if (!selfClosing && RAW_TEXT_TAGS.has(tag)) {
        const closeMatch = new RegExp(`</${tag}\\s*>`, "i").exec(html.slice(lastIndex));
        if (closeMatch) {
          if (closeMatch.index > 0)
            node.children.push({
              kind: "text",
              text: html.slice(lastIndex, lastIndex + closeMatch.index),
            });
          lastIndex += closeMatch.index + closeMatch[0].length;
        }
      } else if (!selfClosing) {
        stack.push(node);
      }
    }
  }
  if (lastIndex < html.length)
    stack.at(-1)!.children.push({ kind: "text", text: html.slice(lastIndex) });
  return root.children;
};

const serializeNodes = (nodes: ReadonlyArray<HtmlNode>): string =>
  nodes
    .map((node) => {
      if (node.kind === "text") return node.text;
      if (node.kind === "comment") return `<!--${node.text}-->`;
      const attrs = Object.entries(node.attrs)
        .map(([k, v]) =>
          v === "" && k !== "style" && k !== "class" ? ` ${k}` : ` ${k}="${escapeAttr(v)}"`,
        )
        .join("");
      if (node.selfClosing || VOID_TAGS.has(node.tag)) {
        return `<${node.tag}${attrs}${node.selfClosing && !VOID_TAGS.has(node.tag) ? " /" : ""}>`;
      }
      return `<${node.tag}${attrs}>${serializeNodes(node.children)}</${node.tag}>`;
    })
    .join("");

const visitElements = (nodes: HtmlNode[], fn: (el: ElementNode) => void): void => {
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    fn(node);
    visitElements(node.children, fn);
  }
};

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

const findNode = (
  nodes: HtmlNode[],
  nodeId: string,
): { readonly list: HtmlNode[]; readonly index: number; readonly node: ElementNode } | null => {
  for (let i = 0; i < nodes.length; i += 1) {
    const cur = nodes[i]!;
    if (cur.kind !== "element") continue;
    if (cur.attrs["data-scuttle-node"] === nodeId) return { list: nodes, index: i, node: cur };
    const found = findNode(cur.children, nodeId);
    if (found) return found;
  }
  return null;
};

export const applyWriteHtml = (
  existingHtml: string,
  input: { readonly targetNodeId?: string; readonly mode?: DesignWriteMode; readonly html: string },
): { readonly html: string; readonly assignedIds: ReadonlyArray<string> } => {
  const mode = input.mode ?? "insert-children";
  const incoming = parseHtml(input.html);
  const assignedIds = assignIds(incoming);
  const root = parseHtml(existingHtml);
  if (!input.targetNodeId) {
    if (mode === "replace-children" || mode === "replace-node") {
      return { html: serializeNodes(incoming), assignedIds };
    }
    return {
      html: serializeNodes(
        mode === "prepend-children" ? [...incoming, ...root] : [...root, ...incoming],
      ),
      assignedIds,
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
  return { html: serializeNodes(root), assignedIds };
};

const parseInlineStyles = (raw: string | undefined): Record<string, string> => {
  const map: Record<string, string> = {};
  if (!raw) return map;
  for (const decl of raw.split(";")) {
    const colon = decl.indexOf(":");
    if (colon === -1) continue;
    const k = decl.slice(0, colon).trim().toLowerCase();
    const v = decl.slice(colon + 1).trim();
    if (k.length > 0 && v.length > 0) map[k] = v;
  }
  return map;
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

export const summarizeTree = (html: string, maxDepth?: number): string => {
  const lines: string[] = [];
  const walk = (list: ReadonlyArray<HtmlNode>, depth: number): void => {
    if (maxDepth !== undefined && depth > maxDepth) return;
    for (const node of list) {
      if (node.kind !== "element") continue;
      const id = node.attrs["data-scuttle-node"] ?? "no-id";
      const namePart = node.attrs["data-name"] ? ` "${node.attrs["data-name"]}"` : "";
      const direct = node.children
        .map((c) => (c.kind === "text" ? c.text.replace(/\s+/g, " ").trim() : ""))
        .filter(Boolean)
        .join(" ");
      const preview = direct
        ? ` ("${direct.length > 48 ? `${direct.slice(0, 45)}...` : direct}")`
        : "";
      lines.push(`${"  ".repeat(depth)}[${id}] <${node.tag}>${namePart}${preview}`);
      walk(node.children, depth + 1);
    }
  };
  walk(parseHtml(html), 0);
  return lines.join("\n");
};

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
    ...(name ? { name } : {}),
    ...(text ? { text } : {}),
    classes: (el.attrs.class ?? "").split(/\s+/).filter(Boolean),
    inlineStyles: parseInlineStyles(el.attrs.style),
    childCount: el.children.filter((c) => c.kind === "element").length,
    html: serializeNodes([el]),
  };
};

const cssToTailwind = (styles: Record<string, string>) => {
  const classes: string[] = [];
  const remaining: Record<string, string> = {};
  for (const [prop, val] of Object.entries(styles)) {
    const mapped =
      EXACT_TW[prop]?.[val] ??
      (TW_SPACE_PREFIX[prop] && TW_SPACE[val]
        ? `${TW_SPACE_PREFIX[prop]}-${TW_SPACE[val]}`
        : undefined) ??
      (prop === "border-radius" ? TW_RADII[val] : undefined);
    if (mapped) classes.push(mapped);
    else remaining[prop] = val;
  }
  return { classes, remaining };
};

const nodeToJsx = (
  node: HtmlNode,
  opts: { readonly format: DesignJsxFormat; readonly includeNodeIds: boolean },
  depth: number,
): string => {
  const indent = "  ".repeat(depth);
  if (node.kind === "comment") return `${indent}{/* ${node.text.trim()} */}`;
  if (node.kind === "text") return node.text.trim() ? `${indent}${node.text.trim()}` : "";
  const classes = (node.attrs.class ?? "").split(/\s+/).filter(Boolean);
  let styles = parseInlineStyles(node.attrs.style);
  if (opts.format === "tailwind" && Object.keys(styles).length > 0) {
    const converted = cssToTailwind(styles);
    classes.push(...converted.classes);
    styles = converted.remaining;
  }
  const attrs: string[] = [];
  for (const [key, val] of Object.entries(node.attrs)) {
    if (key === "class" || key === "style" || (key === "data-scuttle-node" && !opts.includeNodeIds))
      continue;
    const jsxName = JSX_ATTR_MAP[key] ?? key;
    attrs.push(val === "" ? jsxName : `${jsxName}=${JSON.stringify(val)}`);
  }
  if (classes.length > 0) attrs.push(`className=${JSON.stringify(classes.join(" "))}`);
  if (Object.keys(styles).length > 0) {
    const pairs = Object.entries(styles).map(
      ([k, v]) => `${JSON.stringify(toCamel(k))}: ${JSON.stringify(v)}`,
    );
    attrs.push(`style={{ ${pairs.join(", ")} }}`);
  }
  const attrStr = attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
  const children = node.children.map((c) => nodeToJsx(c, opts, depth + 1)).filter(Boolean);
  if (node.selfClosing || VOID_TAGS.has(node.tag) || children.length === 0) {
    return VOID_TAGS.has(node.tag) || node.selfClosing
      ? `${indent}<${node.tag}${attrStr} />`
      : `${indent}<${node.tag}${attrStr}></${node.tag}>`;
  }
  return `${indent}<${node.tag}${attrStr}>\n${children.join("\n")}\n${indent}</${node.tag}>`;
};

export const htmlToJsx = (
  html: string,
  opts: {
    readonly format: DesignJsxFormat;
    readonly includeNodeIds: boolean;
    readonly componentName?: string;
    readonly targetNodeId?: string;
  },
): string => {
  let nodes = parseHtml(html);
  if (opts.targetNodeId) {
    const found = findNode(nodes, opts.targetNodeId);
    if (!found) throw new Error(`Node "${opts.targetNodeId}" was not found.`);
    nodes = [found.node];
  }
  const list = nodes.filter((n) => n.kind !== "text" || n.text.trim().length > 0);
  const body =
    list.length === 1
      ? nodeToJsx(list[0]!, opts, opts.componentName ? 2 : 0)
      : opts.componentName
        ? `    <>\n${list.map((n) => nodeToJsx(n, opts, 3)).join("\n")}\n    </>`
        : `<>\n${list.map((n) => nodeToJsx(n, opts, 1)).join("\n")}\n</>`;
  return opts.componentName
    ? `export function ${opts.componentName}() {\n  return (\n${body}\n  );\n}`
    : body;
};

const buildDocCss = (
  artboard: Pick<DesignArtboard, "height" | "fitContent" | "background" | "css">,
  tokens: ReadonlyArray<DesignToken>,
) => {
  const vars = tokens
    .map((t) => `${t.name.startsWith("--") ? t.name : `--${t.name}`}: ${t.value};`)
    .join(" ");
  const h = artboard.fitContent ? "min-height: 100%;" : `height: ${artboard.height}px;`;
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
