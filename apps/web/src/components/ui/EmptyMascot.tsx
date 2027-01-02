import type { ReactNode } from "react";
import { cn } from "@/lib/utils.ts";
import { SCUTTLE_MARK_PATH } from "./ScuttleLogo.tsx";

export type EmptyMascotKind =
  | "files"
  | "automations"
  | "issues"
  | "work"
  | "reviews"
  | "skills"
  | "agents";

const BODY = "var(--mascot-body)";
const BACK = "var(--mascot-back)";
const PAPER = "var(--mascot-paper)";
const DETAIL = "var(--mascot-detail)";

const TONES = [
  "[--mascot-back:#1d343a] [--mascot-body:#2b4e57] [--mascot-detail:#62b9c4] [--mascot-line:#62b9c4] [--mascot-paper:#1b282c]",
  "in-data-[appearance=light]:[--mascot-back:#b4d3d8] in-data-[appearance=light]:[--mascot-body:#386570]",
  "in-data-[appearance=light]:[--mascot-detail:#b4d3d8] in-data-[appearance=light]:[--mascot-line:#28505a] in-data-[appearance=light]:[--mascot-paper:#f3fafb]",
].join(" ");

function Eyes({ x, y }: { readonly x: number; readonly y: number }) {
  return (
    <path
      d={`M${x - 6} ${y - 3.5}v7M${x + 6} ${y - 3.5}v7`}
      stroke="#fff"
      strokeWidth="3.5"
      strokeLinecap="round"
    />
  );
}

const MASCOTS: Record<EmptyMascotKind, ReactNode> = {
  files: (
    <>
      <path fill={BACK} d="M13 63V24Q13 19 18 19H38L46 27H78Q83 27 83 32V63Z" />
      <g transform="rotate(9 54 29)">
        <rect x="34" y="9" width="39" height="43" rx="4" fill={PAPER} />
        <path d="M41 18H62M41 24H57" />
      </g>
      <path fill={BODY} d="M9 40Q8 34 14 34H82Q88 34 87 40L82 64Q81 70 74 70H22Q15 70 14 64Z" />
      <Eyes x={48} y={51} />
    </>
  ),
  automations: (
    <>
      <path d="M33 65L28 73M63 65L68 73" strokeWidth="3.5" strokeLinecap="round" />
      <path fill={BACK} d="M-10 0A10 10 0 0 1 10 0Z" transform="translate(27 22) rotate(-44)" />
      <path fill={BACK} d="M-10 0A10 10 0 0 1 10 0Z" transform="translate(69 22) rotate(44)" />
      <path d="M48 18V11" />
      <rect x="43" y="7" width="10" height="5" rx="2.5" fill={BACK} />
      <circle cx="48" cy="45" r="27" fill={BODY} />
      <circle cx="48" cy="45" r="21.5" stroke={DETAIL} strokeOpacity=".4" />
      <path stroke={DETAIL} d="M48 27.5v3.5M48 59v3.5M30.5 45H34M62 45h3.5" strokeLinecap="round" />
      <Eyes x={48} y={44} />
    </>
  ),
  issues: (
    <>
      <rect x="25" y="13" width="44" height="57" rx="6" fill={BACK} transform="rotate(-9 47 42)" />
      <rect x="27" y="13" width="45" height="58" rx="6" fill={BODY} />
      <rect x="39" y="8" width="21" height="10" rx="4" fill={PAPER} />
      <Eyes x={49.5} y={35} />
      <path stroke={DETAIL} d="M36 55l3 3 5.5-6.5M50 55.5H63" strokeLinecap="round" />
    </>
  ),
  work: (
    <>
      <path
        fill={BACK}
        d="M34 26V19Q34 11 42 11H54Q62 11 62 19V26H56V20Q56 17 53 17H43Q40 17 40 20V26Z"
      />
      <rect x="11" y="25" width="74" height="46" rx="8" fill={BACK} />
      <path fill={BODY} d="M11 33Q11 25 19 25H77Q85 25 85 33V48Q68 57 48 57Q28 57 11 48Z" />
      <Eyes x={48} y={41} />
    </>
  ),
  reviews: (
    <>
      <rect x="17" y="8" width="45" height="58" rx="6" fill={BACK} />
      <path d="M25 19H44M25 27H36M25 47H31M25 55H36" strokeLinecap="round" />
      <rect
        x="21"
        y="-4.5"
        width="21"
        height="9"
        rx="4.5"
        fill={BACK}
        transform="translate(55 42) rotate(45)"
      />
      <circle cx="55" cy="42" r="22" fill={BODY} />
      <circle cx="55" cy="42" r="17" stroke={DETAIL} strokeOpacity=".4" />
      <Eyes x={55} y={42} />
    </>
  ),
  skills: (
    <g transform="rotate(7 48 44)">
      <path
        fill={BODY}
        d="M28 24H40.3A7 7 0 1 1 51.7 24H64Q70 24 70 30V41.3A7 7 0 1 1 70 52.7V64Q70 70 64 70H51.7A7 7 0 1 0 40.3 70H28Q22 70 22 64V52.7A7 7 0 1 0 22 41.3V30Q22 24 28 24Z"
      />
      <Eyes x={50} y={43} />
    </g>
  ),
  agents: (
    <>
      <g transform="translate(43 3) scale(.42)">
        <path fill={BACK} d={SCUTTLE_MARK_PATH} strokeWidth="2.9" />
      </g>
      <g transform="translate(8 12) scale(.58)">
        <path fill={BODY} d={SCUTTLE_MARK_PATH} strokeWidth="2.1" />
      </g>
      <g transform="rotate(14 42.8 46.8)">
        <Eyes x={44} y={46} />
      </g>
    </>
  ),
};

export function EmptyMascot({
  kind,
  className,
}: {
  readonly kind: EmptyMascotKind;
  readonly className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      data-mascot={kind}
      width="120"
      height="100"
      viewBox="0 0 96 80"
      fill="none"
      stroke="var(--mascot-line)"
      strokeWidth="1.2"
      strokeLinejoin="round"
      className={cn("shrink-0", TONES, className)}
    >
      {MASCOTS[kind]}
    </svg>
  );
}
