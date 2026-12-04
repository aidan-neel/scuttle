import type { BotMood } from "@/lib/botMood.ts";

const EYE_GAP = 10;
const PILL_WIDTH = 9;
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
      x={side * EYE_GAP - PILL_WIDTH / 2}
      y={-height / 2}
      width={PILL_WIDTH}
      height={height}
      rx={PILL_WIDTH / 2}
      fill={ink}
      transform={`rotate(${tilt} ${side * EYE_GAP} 0)`}
    />
  ));
}

function RoundEyes({ ink, rx, ry }: EyesProps & { readonly rx: number; readonly ry: number }) {
  return SIDES.map((side) => (
    <g key={side}>
      <ellipse cx={side * EYE_GAP} cy={0} rx={rx} ry={ry} fill={ink} />
      <circle cx={side * EYE_GAP + rx * 0.35} cy={-ry * 0.4} r={2} fill="#fff" />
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
      strokeWidth={4.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ));
}

const happyArc = (side: -1 | 1) => {
  const x = side * EYE_GAP;
  return `M${x - 5.5} 3.5L${x} -3.5L${x + 5.5} 3.5`;
};

const crossMark = (side: -1 | 1) => {
  const x = side * EYE_GAP;
  return `M${x - 4.2} -4.2L${x + 4.2} 4.2M${x + 4.2} -4.2L${x - 4.2} 4.2`;
};

const sleepyLid = (side: -1 | 1) => {
  const x = side * EYE_GAP;
  return `M${x - 5.5} 1Q${x} 6.5 ${x + 5.5} 1`;
};

export function BotEyes({ mood, ink }: { readonly mood: BotMood; readonly ink: string }) {
  switch (mood) {
    case "idle":
      return <PillEyes ink={ink} height={19} tilt={10} />;
    case "thinking":
      return (
        <g transform="translate(-3 -3)">
          <PillEyes ink={ink} height={14} tilt={4} />
        </g>
      );
    case "working":
      return <PillEyes ink={ink} height={20} tilt={24} />;
    case "streaming":
      return <RoundEyes ink={ink} rx={6} ry={6.5} />;
    case "waiting":
      return <RoundEyes ink={ink} rx={6.5} ry={10} />;
    case "happy":
      return <StrokeEyes ink={ink} d={happyArc} />;
    case "error":
      return <StrokeEyes ink={ink} d={crossMark} />;
    case "sleeping":
      return <StrokeEyes ink={ink} d={sleepyLid} />;
  }
}
