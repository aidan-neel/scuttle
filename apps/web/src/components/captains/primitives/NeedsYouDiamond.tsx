import { cn } from "@/lib/utils";

const SIZES = {
  8: "size-2",
  10: "size-2.5",
  11: "size-[0.6875rem]",
} as const;

export function NeedsYouDiamond({
  size = 10,
  label,
  className,
}: {
  readonly size?: keyof typeof SIZES;
  readonly label?: string;
  readonly className?: string;
}) {
  return (
    <svg
      viewBox="0 0 10 10"
      fill="currentColor"
      className={cn("shrink-0 text-attention", SIZES[size], className)}
      {...(label === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": label })}
    >
      <rect x="1.9" y="1.9" width="6.2" height="6.2" rx="1.4" transform="rotate(45 5 5)" />
    </svg>
  );
}
