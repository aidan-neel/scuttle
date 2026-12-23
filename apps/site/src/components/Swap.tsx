import type { ReactNode } from "react";

interface SwapProps<Face extends string> {
  readonly shown: Face;
  readonly faces: Readonly<Record<Face, ReactNode>>;
}

/** Cross-fades between faces stacked in one spot, which is always as wide as the widest face. */
export function Swap<Face extends string>({ shown, faces }: SwapProps<Face>) {
  return (
    <span className="swap">
      {Object.entries<ReactNode>(faces).map(([face, content]) => (
        <span key={face} aria-hidden={face !== shown}>
          {content}
        </span>
      ))}
    </span>
  );
}
