import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";

const ROWS_BEFORE_MORE = 8;

/** A list of `<li>` rows that shows the first few and a button for the rest. */
export function ExpandableRows({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReadonlyArray<ReactNode>;
}) {
  const [expanded, setExpanded] = useState(false);
  const hidden = expanded ? 0 : Math.max(0, children.length - ROWS_BEFORE_MORE);

  return (
    <>
      <ul aria-label={label}>{hidden > 0 ? children.slice(0, ROWS_BEFORE_MORE) : children}</ul>
      {hidden > 0 && (
        <div className="px-2 py-1">
          <Button variant="ghost" onClick={() => setExpanded(true)}>
            Show {hidden} more
          </Button>
        </div>
      )}
    </>
  );
}
