import type { Icon as MynaIcon } from "@mynaui/icons-react";

export type UiIcon = MynaIcon;

interface IconProps {
  readonly icon: UiIcon;
  readonly className?: string;
  readonly label?: string;
  readonly strokeWidth?: number;
}

const DEFAULT_STROKE_WIDTH = 1.85;

export function Icon({
  icon: IconComponent,
  className,
  label,
  strokeWidth = DEFAULT_STROKE_WIDTH,
}: IconProps) {
  return label === undefined ? (
    <IconComponent
      strokeWidth={strokeWidth}
      {...(className !== undefined ? { className } : {})}
      aria-hidden
    />
  ) : (
    <IconComponent
      strokeWidth={strokeWidth}
      {...(className !== undefined ? { className } : {})}
      role="img"
      aria-label={label}
    />
  );
}
