import { type ReactNode, type HTMLAttributes } from "react";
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

export function Window({
  sidebar,
  toolbar,
  children,
}: {
  sidebar: ReactNode;
  toolbar: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="ss-window" data-kind="sidebar">
      <aside className="ss-window__side">{sidebar}</aside>
      <div className="ss-window__main">
        <div className="ss-window__bar">{toolbar}</div>
        <div className="ss-window__body">{children}</div>
      </div>
    </div>
  );
}

const INK = [
  "var(--ss-ink-1)",
  "var(--ss-ink-2)",
  "var(--ss-ink-3)",
  "var(--ss-ink-4)",
  "var(--ss-ink-5)",
];

export interface BarProps extends HTMLAttributes<HTMLSpanElement> {
  w: number | string;
  h?: number;

  tone?: 1 | 2 | 3 | 4 | 5;
  r?: number;

  shrink?: boolean;
}

export function Bar({ w, h = 6, tone = 3, r = 2, shrink, className, style, ...rest }: BarProps) {
  const gives = shrink ?? (typeof w === "number" && w > h * 3);
  return (
    <span
      {...rest}
      className={`ss-bar${className ? ` ${className}` : ""}`}
      data-shrink={gives || undefined}
      style={{ width: w, height: h, borderRadius: r, background: INK[tone - 1], ...style }}
    />
  );
}

export function Row({
  lead,
  title,
  subtitle,
  meta,
  selected,
  children,
}: {
  lead: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  selected?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="ss-row" data-selected={selected || undefined} data-lead="">
      <span className="ss-row__lead">{lead}</span>
      <span className="ss-row__body">
        <span className="ss-row__head">
          <span className="ss-row__title">{title}</span>
          {meta && <span className="ss-row__meta">{meta}</span>}
        </span>
        {subtitle && <span className="ss-row__subtitle">{subtitle}</span>}
      </span>
      {children}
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
