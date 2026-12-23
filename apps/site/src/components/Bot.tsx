import { BOT_DITHER_PALETTES, botDitherUri, MARK_PATH } from "@web/components/ui/ditherPixels";
import { useEffect, useId, useRef } from "react";

import { AHEAD, type CrewMember, type WatchingFace } from "@/lib/crew";
import { botDither } from "@/lib/dither";
import { eyesFacing, type EyeShape, type Gaze } from "@/lib/gaze";
import { watchPointer } from "@/lib/watchPointer";

const MARK_SIZE = 92;
const MARK_VIEW = "14 14 92 92";
const EYE_INK = "#0d0d0d";

interface BotProps {
  readonly member: CrewMember;
  readonly cells: number;
  readonly className: string;
}

export function Bot({ member, cells, className }: BotProps) {
  const clipId = useId();
  const { stops } = BOT_DITHER_PALETTES[member.color];

  return (
    <svg aria-hidden viewBox={MARK_VIEW} className={`bot ${className}`}>
      <clipPath id={clipId}>
        <path d={MARK_PATH} />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>
        <g transform={`translate(14 14) scale(${MARK_SIZE / cells})`} shapeRendering="crispEdges">
          {botDither(cells).map((path, tone) => (
            <path key={stops[tone]} d={path} fill={stops[tone]} />
          ))}
        </g>
      </g>
      <g transform="rotate(10 60 60)">
        {member.face.kind === "smiling" ? <Smile /> : <WatchingEyes face={member.face} />}
      </g>
    </svg>
  );
}

function WatchingEyes({ face }: { readonly face: WatchingFace }) {
  const eyes = useRef<SVGGElement>(null);

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still || !eyes.current) return;
    return watchPointer(eyes.current, face);
  }, [face]);

  return (
    <g ref={eyes}>
      <Eyes shape={face.shape} gaze={face.rest} />
    </g>
  );
}

function Eyes({ shape, gaze }: { readonly shape: EyeShape; readonly gaze: Gaze }) {
  const [left, right] = eyesFacing(gaze, shape);
  return (
    <>
      <rect {...left} fill={EYE_INK} />
      <rect {...right} fill={EYE_INK} />
    </>
  );
}

function Smile() {
  return (
    <path
      d="M38.5 61q7.5 -16 15 0M66.5 61q7.5 -16 15 0"
      fill="none"
      stroke={EYE_INK}
      strokeLinecap="round"
      strokeWidth="7.5"
    />
  );
}

/** The small square face the app shows beside names and messages. */
export function BotChip({ member }: { readonly member: CrewMember }) {
  return (
    <svg aria-hidden viewBox={MARK_VIEW} className="chip">
      <image
        href={botDitherUri(member.color)}
        x="14"
        y="14"
        width={MARK_SIZE}
        height={MARK_SIZE}
        className="pixelated"
      />
      {member.face.kind === "smiling" ? <Smile /> : <Eyes shape={member.face.shape} gaze={AHEAD} />}
    </svg>
  );
}
