import type { BotMood } from "@/lib/botMood.ts";

const PILL_GAP = 8;
const PILL_WIDTH = 8.6;
const BAR_GAP = 8.6;
const BAR_WIDTH = 10.4;
const BAR_HEIGHT = 7.2;
const ROUND_GAP = 8.5;
const STROKE_GAP = 9;
const STROKE_WIDTH = 5;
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

function BarEyes({ ink }: EyesProps) {
  return SIDES.map((side) => (
    <rect
      key={side}
      x={side * BAR_GAP - BAR_WIDTH / 2}
      y={-BAR_HEIGHT / 2}
      width={BAR_WIDTH}
      height={BAR_HEIGHT}
      rx={BAR_HEIGHT / 2}
      fill={ink}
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
      strokeWidth={STROKE_WIDTH}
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

const squeeze = (side: -1 | 1) => {
  const x = side * STROKE_GAP;
  return `M${x + side * 3.2} -4.6L${x - side * 3.2} 0L${x + side * 3.2} 4.6`;
};

const shutLid = (side: -1 | 1) => {
  const x = side * STROKE_GAP;
  return `M${x - 4.4} 1.5L${x + 4.4} 1.5`;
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
      return <BarEyes ink={ink} />;
    case "streaming":
      return <RoundEyes ink={ink} rx={5.6} ry={6.2} />;
    case "waiting":
      return (
        <g transform="translate(0 -1.5)">
          <RoundEyes ink={ink} rx={6} ry={9} />
        </g>
      );
    case "compacting":
      return <StrokeEyes ink={ink} d={squeeze} />;
    case "happy":
      return <StrokeEyes ink={ink} d={happyArc} />;
    case "error":
      return <StrokeEyes ink={ink} d={crossMark} />;
    case "sleeping":
      return <StrokeEyes ink={ink} d={sleepyLid} />;
    case "offline":
      return <StrokeEyes ink={ink} d={shutLid} />;
  }
}
