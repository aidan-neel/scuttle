import type { ReactNode } from "react";
import { cn } from "@/lib/utils.ts";

export const CODE_PILL =
  "rounded-[4px] bg-(--code-pill-bg) box-decoration-clone px-[0.3em] py-[0.08em] font-mono font-normal shadow-[inset_0_0_0_1px_var(--code-pill-edge)] [-webkit-text-stroke:0]";

export function CodePill({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return <code className={cn(CODE_PILL, className)}>{children}</code>;
}

/**
 * Plain text with `backticked` spans shown as code pills, for messages such as a server error that
 * names a command, each kept on one line. A backtick without a partner stays as written.
 */
export function InlineCodeText({ text }: { readonly text: string }) {
  const parts = text.split("`");
  if (parts.length < 3) return <>{text}</>;
  const closed =
    parts.length % 2 === 1 ? parts : [...parts.slice(0, -2), parts.slice(-2).join("`")];

  return closed.map((part, index) =>
    index % 2 === 1 ? (
      <CodePill key={index} className="whitespace-nowrap">
        {part}
      </CodePill>
    ) : (
      part
    ),
  );
}

const TARGET_VERB = /^(Read|Reading|Edited|Editing|Wrote|Writing|Searched|Searching) (.+)$/;
/** A file path or name (`src/app.ts`, `README.md`) or a quoted query (`"idempotency"`). */
const CODE_LIKE = /^(?:"[^"]+"|[^\s"]*[./][^\s"]*)$/;

/**
 * Splits a tool phrase such as `Reading src/app.ts` into its verb and the path or query it names,
 * so the target can sit in a code pill. Prose targets such as `Writing the reply` stay plain.
 */
export const codeTarget = (
  phrase: string,
): { readonly verb: string; readonly target: string } | null => {
  const match = TARGET_VERB.exec(phrase.trim());
  if (match === null) return null;
  const [, verb = "", target = ""] = match;
  return CODE_LIKE.test(target) ? { verb, target } : null;
};

/** `Editing src/routes/replay.ts` as `Editing replay.ts`, for a line with no room for the folder. */
export const shortPhrase = (phrase: string): string => {
  const split = codeTarget(phrase);
  if (split === null || split.target.startsWith('"')) return phrase;
  return `${split.verb} ${split.target.split("/").findLast((part) => part !== "") ?? split.target}`;
};

export function ToolPhrase({
  phrase,
  pillClassName,
}: {
  readonly phrase: string;
  readonly pillClassName?: string;
}) {
  const split = codeTarget(phrase);
  if (split === null) return <>{phrase}</>;

  return (
    <>
      {split.verb}{" "}
      <CodePill className={cn("text-[0.75rem]", pillClassName)}>{split.target}</CodePill>
    </>
  );
}
