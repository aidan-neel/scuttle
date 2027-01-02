import type { MarkedToken, Token, Tokens } from "marked";
import type { ReactNode } from "react";
import { lexMarkdown } from "@/components/thread/markdownLex.ts";
import { withoutTaskCheckbox } from "@/components/thread/markdownTasks.ts";
import { cn } from "@/lib/utils";

const CODE = "type-mono-label rounded-key bg-(--wash-strong) px-[0.3125rem] py-0.5 text-fg";
const SAFE_LINK = /^(?:https?:|mailto:)/i;

const isMarked = (token: Token): token is MarkedToken => token.type in KNOWN;

const KNOWN: Readonly<Record<MarkedToken["type"], true>> = {
  blockquote: true,
  br: true,
  checkbox: true,
  code: true,
  codespan: true,
  def: true,
  del: true,
  em: true,
  escape: true,
  heading: true,
  hr: true,
  html: true,
  image: true,
  link: true,
  list: true,
  list_item: true,
  paragraph: true,
  space: true,
  strong: true,
  table: true,
  text: true,
};

function Inline({ tokens }: { readonly tokens: ReadonlyArray<Token> | undefined }) {
  return tokens?.filter(isMarked).map((token, index) => <InlineToken key={index} token={token} />);
}

function InlineToken({ token }: { readonly token: MarkedToken }): ReactNode {
  switch (token.type) {
    case "strong":
      return (
        <strong className="font-semibold text-fg">
          <Inline tokens={token.tokens} />
        </strong>
      );
    case "em":
      return (
        <em>
          <Inline tokens={token.tokens} />
        </em>
      );
    case "del":
      return (
        <del className="text-fg-muted">
          <Inline tokens={token.tokens} />
        </del>
      );
    case "codespan":
      return <code className={cn(CODE, "box-decoration-clone")}>{token.text}</code>;
    case "br":
      return <br />;
    case "link":
      if (!SAFE_LINK.test(token.href)) return <Inline tokens={token.tokens} />;
      return (
        <a
          href={token.href}
          tabIndex={0}
          target="_blank"
          rel="noreferrer"
          className="rounded-[0.1875rem] text-input underline decoration-input/40 underline-offset-2 outline-none hover:decoration-input focus-visible:shadow-focus"
        >
          <Inline tokens={token.tokens} />
        </a>
      );
    case "text":
      return token.tokens === undefined ? token.text : <Inline tokens={token.tokens} />;
    case "escape":
    case "image":
      return token.text;
    case "html":
      return token.raw;
    default:
      return null;
  }
}

function Heading({ token }: { readonly token: Tokens.Heading }) {
  const children = <Inline tokens={token.tokens} />;
  if (token.depth === 1) return <h1 className="type-serif-h1 text-fg">{children}</h1>;
  if (token.depth === 2) return <h2 className="type-serif-h2 pt-2 text-fg">{children}</h2>;
  return <h3 className="pt-2 text-prompt font-semibold text-fg">{children}</h3>;
}

function List({ list }: { readonly list: Tokens.List }) {
  const Tag = list.ordered ? "ol" : "ul";
  const first = typeof list.start === "number" ? list.start : 1;
  return (
    <Tag className="flex flex-col gap-2">
      {list.items.map((item, index) => (
        <li key={index} className="flex gap-2.5">
          {item.task ? (
            <input
              type="checkbox"
              checked={item.checked ?? false}
              readOnly
              disabled
              aria-label={item.checked ? "Done" : "Not done"}
              className="mt-1 size-3.5 shrink-0 accent-primary"
            />
          ) : list.ordered ? (
            <span className="shrink-0 text-fg-faint tabular-nums">{first + index}.</span>
          ) : (
            <span aria-hidden className="mt-[0.5625rem] size-1 shrink-0 rounded-full bg-fg-faint" />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-2 [&>p]:pb-0">
            <Blocks tokens={item.task ? withoutTaskCheckbox(item.tokens) : item.tokens} />
          </div>
        </li>
      ))}
    </Tag>
  );
}

function Table({ table }: { readonly table: Tokens.Table }) {
  return (
    <div className="overflow-x-auto pb-1">
      <table className="w-full text-left text-label">
        <thead>
          <tr>
            {table.header.map((cell, column) => (
              <th key={column} className="py-1 pr-4 font-semibold text-fg">
                <Inline tokens={cell.tokens} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, column) => (
                <td key={column} className="py-1 pr-4 align-top">
                  <Inline tokens={cell.tokens} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Block({ token }: { readonly token: MarkedToken }): ReactNode {
  switch (token.type) {
    case "heading":
      return <Heading token={token} />;
    case "paragraph":
      return (
        <p className="pb-1">
          <Inline tokens={token.tokens} />
        </p>
      );
    case "text":
      return (
        <p>
          <InlineToken token={token} />
        </p>
      );
    case "list":
      return <List list={token} />;
    case "code":
      return (
        <pre className="type-mono-code overflow-x-auto rounded-option bg-(--wash) shadow-raised px-3 py-2.5 text-fg">
          <code>{token.text}</code>
        </pre>
      );
    case "blockquote":
      return (
        <blockquote className="flex flex-col gap-2 rounded-option bg-(--wash) px-3 py-2">
          <Blocks tokens={token.tokens} />
        </blockquote>
      );
    case "table":
      return <Table table={token} />;
    case "hr":
      return <hr className="my-2 h-px border-0 bg-edge" />;
    case "html":
      return <p className="whitespace-pre-wrap">{token.raw}</p>;
    default:
      return null;
  }
}

function Blocks({ tokens }: { readonly tokens: ReadonlyArray<Token> }) {
  return tokens.filter(isMarked).map((token, index) => <Block key={index} token={token} />);
}

/** Drive files read like a document, so headings are serif and raw HTML stays visible as text. */
export function DriveMarkdown({ text }: { readonly text: string }) {
  return (
    <article className="flex flex-col gap-2 text-prompt break-words text-fg-secondary">
      <Blocks tokens={lexMarkdown(text, true)} />
    </article>
  );
}
