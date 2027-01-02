import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { resolveRowTrailing, RowTrailing, type RowSignals } from "./RowTrailing.tsx";

/** Keeps a hovered row's highlight clear of the selected one beside it. */
export const ROW_LIST = "flex flex-col gap-0.5 empty:hidden";

const ROW =
  "flex w-full min-w-0 cursor-pointer items-center rounded-row px-2 text-left text-label outline-none select-none transition-[background-color,color] duration-(--dur-hover) ease-hover focus-visible:shadow-focus";

const DENSITY = {
  list: "h-[1.875rem] gap-[0.5625rem]",
  sidebar: "h-7 gap-2",
} as const;

type CaptainListRowProps = Omit<useRender.ComponentProps<"button">, "children"> & {
  readonly name: string;
  readonly glyph: ReactNode;
  readonly activity?: string;
  readonly meta?: ReactNode;
  readonly signals?: RowSignals;
  readonly density?: keyof typeof DENSITY;
  readonly selected?: boolean;
  readonly trailingClassName?: string;
  readonly className?: string;
};

export function CaptainListRow({
  name,
  glyph,
  activity,
  meta,
  signals = {},
  density = "list",
  selected = false,
  trailingClassName,
  className,
  render = <button type="button" tabIndex={0} />,
  ...props
}: CaptainListRowProps) {
  return useRender({
    defaultTagName: "button",
    render,
    props: mergeProps<"button">(
      {
        "aria-current": selected ? "true" : undefined,
        className: cn(
          ROW,
          DENSITY[density],
          activity && "gap-3 text-body",
          selected
            ? "bg-selected font-semibold text-fg"
            : "text-fg-secondary hover:bg-(--wash) active:bg-(--wash-strong)",
          className,
        ),
        children: (
          <>
            <span
              className={cn("grid shrink-0 place-items-center", activity ? "w-7" : "w-[1.125rem]")}
            >
              {glyph}
            </span>
            <span className="min-w-0 flex-1">
              <span className={cn("block truncate", activity && "font-medium text-fg")}>
                {name}
              </span>
              {activity && (
                <span className="block truncate text-label font-normal text-fg-muted">
                  {activity}
                </span>
              )}
            </span>
            {meta !== undefined && (
              <span className="shrink-0 text-meta font-normal text-fg-faint tabular-nums">
                {meta}
              </span>
            )}
            <span className={cn("contents", trailingClassName)}>
              <RowTrailing slot={resolveRowTrailing(signals)} />
            </span>
          </>
        ),
      },
      props,
    ),
  });
}
