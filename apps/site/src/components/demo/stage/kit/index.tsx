import type { ReactNode } from "react";
import "./parts.css";

export function Stage({
  children,
  mark,
  still,
}: {
  children: ReactNode;
  mark: string;
  still: boolean;
}) {
  return (
    <div className="ss-fit" aria-hidden>
      <div
        className="ss-stage"
        data-mark={mark}
        data-still={still || undefined}
        data-theme="dark"
        data-palette="accent"
        data-fidelity="standard"
      >
        {children}
      </div>
    </div>
  );
}

export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div className="ss-collapse" data-open={open || undefined} data-reveal="drop">
      <div className="ss-collapse__inner">
        <div className="ss-collapse__glide">{children}</div>
      </div>
    </div>
  );
}
