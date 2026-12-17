import { BOT_SHAPE_GEOMETRY, BOT_COLOR_SWATCHES } from "@web/components/ui/botIdenticonShapes";
import { BotEyes } from "@web/components/ui/BotIdenticonEyes";

const agents = {
  Ada: {
    shape: "sparkle",
    color: "teal",
  },
  Finn: {
    shape: "drop",
    color: "yellow",
  },
  Pip: {
    shape: "puff",
    color: "violet",
  },
} as const;

type Name = keyof typeof agents;

export function Bot({ name, size = 22 }: { readonly name: Name; readonly size?: number }) {
  const { shape, color } = agents[name];
  const { path, eyes } = BOT_SHAPE_GEOMETRY[shape];
  const { body, eye } = BOT_COLOR_SWATCHES[color];
  return (
    <svg aria-hidden="true" viewBox="0 0 100 100" width={size} height={size}>
      <path d={path} fill={body} />
      <g transform={`translate(${eyes[0]} ${eyes[1]})`}>
        <BotEyes mood="idle" ink={eye} />
      </g>
    </svg>
  );
}
