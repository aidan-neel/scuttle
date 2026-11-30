export interface ElementNode {
  readonly kind: "element";
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
  selfClosing: boolean;
}
export type HtmlNode =
  | ElementNode
  | { readonly kind: "text"; text: string }
  | { readonly kind: "comment"; text: string };

export const VOID_TAGS = new Set(
  "area,base,br,col,embed,hr,img,input,link,meta,param,source,track,wbr".split(","),
);
export const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title"]);

export const parsePairs = (spec: string): Record<string, string> =>
  Object.fromEntries(spec.split(",").map((pair) => pair.split(":") as [string, string]));

export const escapeAttr = (v: string): string =>
  v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
export const escapeText = (v: string): string =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ENTITIES = parsePairs('&quot;:",&amp;:&,&lt;:<,&gt;:>');
const decodeAttr = (v: string): string =>
  v.replace(/&#39;/g, "'").replace(/&(quot|lt|gt|amp);/g, (m) => ENTITIES[m] ?? m);
const parseAttributes = (raw: string): Record<string, string> => {
  const attrs: Record<string, string> = {};
  for (const m of raw.matchAll(
    /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+)))?/g,
  )) {
    attrs[m[1]!.toLowerCase()] = decodeAttr(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
};

export const parseHtml = (html: string): HtmlNode[] => {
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

export const serializeNodes = (nodes: ReadonlyArray<HtmlNode>): string =>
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

export const visitElements = (nodes: HtmlNode[], fn: (el: ElementNode) => void): void => {
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    fn(node);
    visitElements(node.children, fn);
  }
};

export const findNode = (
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

const splitDeclarations = (raw: string): ReadonlyArray<string> => {
  const declarations: string[] = [];
  let current = "";
  let quote = "";
  let depth = 0;
  for (const ch of raw) {
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === ";" && depth === 0) {
      declarations.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  return [...declarations, current];
};

export const parseInlineStyles = (raw: string | undefined): Record<string, string> => {
  const map: Record<string, string> = {};
  if (!raw) return map;
  for (const decl of splitDeclarations(raw)) {
    const colon = decl.indexOf(":");
    if (colon === -1) continue;
    const k = decl.slice(0, colon).trim().toLowerCase();
    const v = decl.slice(colon + 1).trim();
    if (k.length > 0 && v.length > 0) map[k] = v;
  }
  return map;
};
