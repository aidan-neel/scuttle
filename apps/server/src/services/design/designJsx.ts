import type { DesignJsxFormat } from "@scuttle/contracts";
import {
  type ElementNode,
  findNode,
  type HtmlNode,
  parseHtml,
  parseInlineStyles,
  parsePairs,
  RAW_TEXT_TAGS,
  VOID_TAGS,
} from "./designHtmlTree.ts";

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

const toCamel = (p: string): string =>
  p.startsWith("--") ? p : p.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());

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

const jsxText = (text: string): string =>
  text
    .replace(/[{}>]/g, (ch) => (ch === ">" ? "&gt;" : `{"${ch}"}`))
    .replace(/\s+/g, " ")
    .trim();

const jsxAttr = (name: string, val: string): string => {
  const jsxName = JSX_ATTR_MAP[name] ?? name;
  if (val === "") return jsxName;
  return /["\\\n]/.test(val)
    ? `${jsxName}={${JSON.stringify(val)}}`
    : `${jsxName}="${val.replace(/&(?=#?\w+;)/g, "&amp;")}"`;
};

const JSX_SPACE = '{" "}';

const hasText = (node: HtmlNode): boolean => node.kind === "text" && node.text.trim().length > 0;

const textToJsx = (
  text: string,
  position: { readonly first: boolean; readonly last: boolean; readonly inProse: boolean },
): string => {
  const core = jsxText(text);
  if (!core) return position.inProse && !position.first && !position.last ? JSX_SPACE : "";
  const before = /^\s/.test(text) && !position.first ? JSX_SPACE : "";
  const after = /\s$/.test(text) && !position.last ? JSX_SPACE : "";
  return `${before}${core}${after}`;
};

interface JsxOptions {
  readonly format: DesignJsxFormat;
  readonly includeNodeIds: boolean;
}

const childrenToJsx = (el: ElementNode, opts: JsxOptions, depth: number): string[] => {
  const indent = "  ".repeat(depth);
  const inProse = el.children.some(hasText);
  return el.children.flatMap((child, index) => {
    if (child.kind !== "text") return [nodeToJsx(child, opts, depth)];
    const code = textToJsx(child.text, {
      first: index === 0,
      last: index === el.children.length - 1,
      inProse,
    });
    return code ? [`${indent}${code}`] : [];
  });
};

const nodeToJsx = (node: HtmlNode, opts: JsxOptions, depth: number): string => {
  const indent = "  ".repeat(depth);
  if (node.kind === "comment")
    return `${indent}{/* ${node.text.trim().replaceAll("*/", "* /")} */}`;
  if (node.kind === "text") return `${indent}${jsxText(node.text)}`;
  const classes = (node.attrs.class ?? "").split(/\s+/).filter(Boolean);
  let styles = parseInlineStyles(node.attrs.style);
  if (opts.format === "tailwind" && Object.keys(styles).length > 0) {
    const converted = cssToTailwind(styles);
    classes.push(...converted.classes);
    styles = converted.remaining;
  }
  const attrs = Object.entries(node.attrs).flatMap(([key, val]) =>
    key === "class" || key === "style" || (key === "data-scuttle-node" && !opts.includeNodeIds)
      ? []
      : [jsxAttr(key, val)],
  );
  if (classes.length > 0) attrs.push(jsxAttr("class", classes.join(" ")));
  if (Object.keys(styles).length > 0) {
    const pairs = Object.entries(styles).map(
      ([k, v]) => `${JSON.stringify(toCamel(k))}: ${JSON.stringify(v)}`,
    );
    attrs.push(`style={{ ${pairs.join(", ")} }}`);
  }
  const attrStr = attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
  if (node.selfClosing || VOID_TAGS.has(node.tag)) return `${indent}<${node.tag}${attrStr} />`;
  if (RAW_TEXT_TAGS.has(node.tag)) {
    const raw = node.children.map((c) => (c.kind === "element" ? "" : c.text)).join("");
    return `${indent}<${node.tag}${attrStr}>${raw ? `{${JSON.stringify(raw)}}` : ""}</${node.tag}>`;
  }
  const children = childrenToJsx(node, opts, depth + 1);
  return children.length === 0
    ? `${indent}<${node.tag}${attrStr}></${node.tag}>`
    : `${indent}<${node.tag}${attrStr}>\n${children.join("\n")}\n${indent}</${node.tag}>`;
};

export const htmlToJsx = (
  html: string,
  opts: {
    readonly format: DesignJsxFormat;
    readonly includeNodeIds: boolean;
    readonly componentName?: string | undefined;
    readonly targetNodeId?: string | undefined;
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
