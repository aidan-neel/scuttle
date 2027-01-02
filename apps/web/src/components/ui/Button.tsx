import { Button as BaseButton } from "@base-ui/react/button";
import { type ComponentProps, type ReactNode, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { Tooltip, type TooltipAlign, type TooltipSide } from "./Tooltip.tsx";

type ButtonVariant =
  | "primary"
  | "keycap"
  | "secondary"
  | "outline"
  | "ghost"
  | "quiet"
  | "destructive";
type ButtonSize = "sm" | "md" | "dialog" | "lg" | "icon" | "icon-sm";

const BASE = [
  "relative inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap select-none outline-none",
  "text-button leading-none font-normal",
  "shadow-(--button-shadow) focus-visible:shadow-[var(--shadow-focus),var(--button-shadow)]",
  "transition-[background-color,color,box-shadow,transform,--button-top,--button-bottom] duration-(--dur-hover) ease-hover",
  "active:scale-[0.98] active:duration-(--dur-tap) active:ease-out",
  "disabled:pointer-events-none disabled:cursor-default disabled:opacity-40 data-disabled:pointer-events-none data-disabled:cursor-default data-disabled:opacity-40",
  "[&_svg]:pointer-events-none [&_svg]:shrink-0",
].join(" ");

const FILL = "[background:linear-gradient(180deg,var(--button-top),var(--button-bottom))]";
const WASH = "hover:bg-(--wash) active:bg-(--wash-strong)";
const FLAT = "[--button-shadow:0_0_transparent]";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: [
    FILL,
    "font-medium text-on-primary [--button-shadow:var(--shadow-primary)]",
    "[--button-top:var(--fill-primary-top)] [--button-bottom:var(--fill-primary-bottom)]",
    "hover:[--button-top:var(--fill-primary-hover-top)] hover:[--button-bottom:var(--fill-primary-hover-bottom)]",
    "active:[--button-top:var(--fill-primary-press-top)] active:[--button-bottom:var(--fill-primary-press-bottom)]",
  ].join(" "),
  keycap: [
    "font-medium text-(--keycap-fg) [background:var(--keycap-bg)] [--button-shadow:var(--keycap-shadow)]",
    "hover:[background:var(--keycap-bg-hover)] active:[background:var(--keycap-bg-press)]",
  ].join(" "),
  secondary: [
    FILL,
    "text-fg [--button-shadow:var(--shadow-raised)]",
    "[--button-top:var(--fill-raised-top)] [--button-bottom:var(--fill-raised-bottom)]",
    "hover:[--button-top:var(--fill-raised-hover-top)] hover:[--button-bottom:var(--fill-raised-hover-bottom)]",
    "active:[--button-top:var(--fill-raised-press-top)] active:[--button-bottom:var(--fill-raised-press-bottom)]",
  ].join(" "),
  outline: `bg-transparent text-fg ${WASH} [--button-shadow:inset_0_0_0_1px_var(--color-edge)] hover:[--button-shadow:inset_0_0_0_1px_var(--color-edge-strong)]`,
  ghost: `bg-transparent text-fg-secondary hover:text-fg ${FLAT} ${WASH}`,
  quiet: `bg-transparent text-fg ${FLAT} ${WASH}`,
  destructive: `bg-danger/14 text-danger [--button-shadow:inset_0_0_0_1px_color-mix(in_oklab,var(--color-danger)_22%,transparent)] hover:bg-danger/20 active:bg-danger/24`,
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-6 gap-1 rounded-chip px-[0.4375rem] text-label [&_svg:not([class*=size-])]:size-3.5",
  md: "h-7 gap-1.5 rounded-control px-[0.5625rem] [&_svg:not([class*=size-])]:size-[0.9375rem]",
  dialog:
    "h-[1.875rem] gap-1.5 rounded-control px-3 text-[0.84375rem] [&_svg:not([class*=size-])]:size-[0.9375rem]",
  lg: "h-8 gap-2 rounded-control px-[0.6875rem] text-body [&_svg:not([class*=size-])]:size-[1.0625rem]",
  icon: "size-7 rounded-control [&_svg:not([class*=size-])]:size-[1.0625rem]",
  "icon-sm": "size-[1.375rem] rounded-chip [&_svg:not([class*=size-])]:size-[0.9375rem]",
};

export const buttonClass = (
  variant: ButtonVariant = "secondary",
  size: ButtonSize = "md",
  className?: string,
) => cn(BASE, VARIANTS[variant], SIZES[size], className);

export const resolveButtonTooltip = (input: {
  readonly tooltip?: ReactNode | false;
  readonly title?: string | undefined;
  readonly ariaLabel?: string | undefined;
  readonly size: ButtonSize;
}): ReactNode | null => {
  if (input.tooltip === false) return null;
  if (input.tooltip !== undefined && input.tooltip !== null && input.tooltip !== "") {
    return input.tooltip;
  }
  const trimmedTitle = input.title?.trim();
  if (trimmedTitle && trimmedTitle.length > 0) return trimmedTitle;
  if (input.size === "icon" || input.size === "icon-sm") {
    const trimmedLabel = input.ariaLabel?.trim();
    if (trimmedLabel && trimmedLabel.length > 0) return trimmedLabel;
  }
  return null;
};

const MORPH_TRANSITION = "width 200ms cubic-bezier(0.23, 1, 0.32, 1)";
const FILL_CLASS = /(?:^|\s)(?:w-full|flex-1|grow|basis-\S+|justify-(?:between|start|end))(?:\s|$)/;

export const shouldMorphWidth = (input: {
  readonly morphWidth: boolean;
  readonly size: ButtonSize;
  readonly className?: string | undefined;
}): boolean =>
  input.morphWidth &&
  input.size !== "icon" &&
  input.size !== "icon-sm" &&
  !FILL_CLASS.test(input.className ?? "");

const morphCallbacks = new WeakMap<Element, (width: number) => void>();
let morphObserver: ResizeObserver | null = null;

// Kept out of `observeMorph`: a callback made there holds the first button, and its page, forever.
const onMorphResize: ResizeObserverCallback = (entries) => {
  for (const entry of entries) {
    const width = entry.borderBoxSize[0]?.inlineSize ?? entry.contentRect.width;
    morphCallbacks.get(entry.target)?.(width);
  }
};

const observeMorph = (element: Element, onWidth: (width: number) => void) => {
  morphObserver ??= new ResizeObserver(onMorphResize);
  morphCallbacks.set(element, onWidth);
  morphObserver.observe(element);
  return () => {
    morphCallbacks.delete(element);
    morphObserver?.unobserve(element);
  };
};

let fontsSettled = typeof document === "undefined" || document.fonts?.status === "loaded";
if (!fontsSettled && typeof document !== "undefined" && document.fonts !== undefined) {
  void document.fonts.ready.then(() => {
    requestAnimationFrame(() => {
      fontsSettled = true;
    });
  });
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

let reducedMotion: boolean | null = null;

const prefersReducedMotion = (): boolean => {
  if (reducedMotion !== null) return reducedMotion;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    reducedMotion = true;
    return reducedMotion;
  }

  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  reducedMotion = query.matches;
  query.addEventListener("change", (event) => {
    reducedMotion = event.matches;
  });

  return reducedMotion;
};

const motionAllowed = () =>
  fontsSettled &&
  typeof document !== "undefined" &&
  document.documentElement.dataset.render !== "software" &&
  !prefersReducedMotion();

function useMorphWidth(enabled: boolean) {
  const outerRef = useRef<HTMLSpanElement>(null);
  const innerRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!enabled || outer === null || inner === null) return;
    let previous: number | null = null;
    const settle = (event: TransitionEvent) => {
      if (event.target !== outer || event.propertyName !== "width") return;
      outer.removeEventListener("transitionend", settle);
      outer.style.width = "";
      outer.style.transition = "";
      outer.style.overflowX = "";
    };
    const stop = observeMorph(inner, (next) => {
      const from = outer.style.width === "" ? previous : outer.getBoundingClientRect().width;
      previous = next;
      if (from === null || from === 0 || next === 0 || Math.abs(next - from) <= 0.5) return;
      if (!motionAllowed()) return;
      outer.style.transition = "none";
      outer.style.overflowX = "clip";
      outer.style.width = `${from}px`;
      outer.getBoundingClientRect();
      outer.style.transition = MORPH_TRANSITION;
      outer.style.width = `${next}px`;
      outer.addEventListener("transitionend", settle);
    });
    return () => {
      stop();
      outer.removeEventListener("transitionend", settle);
      outer.style.width = "";
      outer.style.transition = "";
      outer.style.overflowX = "";
    };
  }, [enabled]);

  return { outerRef, innerRef };
}

type ButtonProps = ComponentProps<typeof BaseButton> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  tooltip?: ReactNode | false;
  tooltipSide?: TooltipSide;
  tooltipAlign?: TooltipAlign;
  tooltipDelay?: number;
  morphWidth?: boolean;
  className?: string | undefined;
};

export function Button({
  variant = "secondary",
  size = "md",
  tooltip,
  tooltipSide,
  tooltipAlign,
  tooltipDelay,
  title,
  className,
  morphWidth = true,
  children,
  ...props
}: ButtonProps) {
  const morph = shouldMorphWidth({ morphWidth, size, className });
  const { outerRef, innerRef } = useMorphWidth(morph);
  const resolvedTooltip = resolveButtonTooltip({
    tooltip,
    title,
    ariaLabel: props["aria-label"],
    size,
  });

  const button = (
    <BaseButton
      data-variant={variant}
      className={buttonClass(variant, size, className)}
      title={resolvedTooltip === null ? title : undefined}
      {...props}
    >
      {morph ? (
        <span ref={outerRef} className="inline-flex shrink-0 items-center gap-[inherit]">
          <span
            ref={innerRef}
            className="inline-flex shrink-0 items-center justify-center gap-[inherit] whitespace-nowrap"
          >
            {children}
          </span>
        </span>
      ) : (
        children
      )}
    </BaseButton>
  );

  if (resolvedTooltip === null) return button;

  const suppressTooltip = Boolean(props.disabled) && !props.focusableWhenDisabled;
  return (
    <Tooltip
      content={resolvedTooltip}
      disabled={suppressTooltip}
      side={tooltipSide}
      align={tooltipAlign}
      delay={tooltipDelay}
    >
      {button}
    </Tooltip>
  );
}
