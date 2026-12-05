import type { BotMood } from "@/lib/botMood.ts";

const PILL_GAP = 8;
const PILL_WIDTH = 8.6;
const ROUND_GAP = 8.5;
const STROKE_GAP = 9;
const SIDES = [-1, 1] as const;

interface EyesProps {
  readonly ink: string;
}

function PillEyes({
  ink,
  height,
  tilt,
}: EyesProps & { readonly height: number; readonly tilt: number }) {
  return SIDES.map((side) => (
    <rect
      key={side}
      x={side * PILL_GAP - PILL_WIDTH / 2}
      y={-height / 2}
      width={PILL_WIDTH}
      height={height}
      rx={PILL_WIDTH / 2}
      fill={ink}
      transform={`rotate(${tilt} ${side * PILL_GAP} 0)`}
    />
  ));
}

function RoundEyes({ ink, rx, ry }: EyesProps & { readonly rx: number; readonly ry: number }) {
  return SIDES.map((side) => (
    <g key={side}>
      <ellipse cx={side * ROUND_GAP} cy={0} rx={rx} ry={ry} fill={ink} />
      <circle cx={side * ROUND_GAP + rx * 0.35} cy={-ry * 0.4} r={1.9} fill="#fff" />
    </g>
  ));
}

function StrokeEyes({ ink, d }: EyesProps & { readonly d: (side: -1 | 1) => string }) {
  return SIDES.map((side) => (
    <path
      key={side}
      d={d(side)}
      fill="none"
      stroke={ink}
      strokeWidth={4.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ));
}

const happyArc = (side: -1 | 1) => {
  const x = side * STROKE_GAP;
  return `M${x - 5} 3.4L${x} -3.4L${x + 5} 3.4`;
};

const crossMark = (side: -1 | 1) => {
  const x = side * STROKE_GAP;
  return `M${x - 4} -4L${x + 4} 4M${x + 4} -4L${x - 4} 4`;
};

const sleepyLid = (side: -1 | 1) => {
  const x = side * STROKE_GAP;
  return `M${x - 5} 0.5Q${x} 6.5 ${x + 5} 0.5`;
};

export function BotEyes({ mood, ink }: { readonly mood: BotMood; readonly ink: string }) {
  switch (mood) {
    case "idle":
      return <PillEyes ink={ink} height={19} tilt={-16} />;
    case "thinking":
      return (
        <g transform="translate(-3 -3.5)">
          <PillEyes ink={ink} height={12} tilt={-6} />
        </g>
      );
    case "working":
      return <PillEyes ink={ink} height={20} tilt={14} />;
    case "streaming":
      return <RoundEyes ink={ink} rx={5.6} ry={6.2} />;
    case "waiting":
      return <RoundEyes ink={ink} rx={6} ry={9.5} />;
    case "happy":
      return <StrokeEyes ink={ink} d={happyArc} />;
    case "error":
      return <StrokeEyes ink={ink} d={crossMark} />;
    case "sleeping":
      return <StrokeEyes ink={ink} d={sleepyLid} />;
  }
}
