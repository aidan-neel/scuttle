import type { ReactNode } from "react";
import { cn } from "@/lib/utils.ts";

export const CODE_PILL =
  "rounded-[5px] bg-(--code-pill-bg) box-decoration-clone px-1.5 py-px font-mono font-normal [-webkit-text-stroke:0]";

export function CodePill({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return <code className={cn(CODE_PILL, className)}>{children}</code>;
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
