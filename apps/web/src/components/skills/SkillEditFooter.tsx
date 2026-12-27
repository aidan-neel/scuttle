import { ArrowUp as ArrowUpIcon, EditOne as EditOneIcon } from "@mynaui/icons-react";
import type { Agent } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useId, useState } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { easeOut, spring } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils.ts";

/** Set inline, where Motion can counter-scale it while the Ask button grows into the prompt bar. */
const SURFACE_RADIUS_PX = 10;

const SWAP = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.18, ease: easeOut } },
  exit: { opacity: 0, transition: { duration: 0.1, ease: easeOut } },
} as const;

/** Text in the path of the bar and the identicon waits for them to pass before it fades in. */
const AFTER_GLIDE = { duration: 0.14, delay: 0.16, ease: easeOut } as const;

const LIFT = { rest: { y: 0, scale: 1 }, hover: { y: -1 }, press: { y: 0, scale: 0.975 } } as const;
const NUDGE = { rest: { x: 0, y: 0, rotate: 0 }, hover: { x: 1, y: -1, rotate: -8 } } as const;
const PERK = { rest: { rotate: 0, scale: 1 }, hover: { rotate: -10, scale: 1.12 } } as const;

const PAIR = "absolute inset-0 grid grid-cols-2 gap-2";
const ACTION =
  "group/action relative flex min-w-0 cursor-pointer items-center justify-center gap-2 rounded-[0.625rem] px-3 text-label text-fg outline-none focus-visible:shadow-focus disabled:cursor-default disabled:text-fg-muted";
const ACTION_SURFACE =
  "absolute inset-0 bg-fg/[0.06] transition-colors duration-(--dur-hover) group-hover/action:bg-fg/10 group-disabled/action:bg-fg/[0.045]";

function ActionButton({
  still,
  disabled,
  autoFocus = false,
  onClick,
  children,
}: {
  readonly still: boolean;
  readonly disabled: boolean;
  readonly autoFocus?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      tabIndex={0}
      disabled={disabled}
      autoFocus={autoFocus}
      onClick={onClick}
      variants={LIFT}
      initial="rest"
      animate="rest"
      {...(still || disabled ? {} : { whileHover: "hover", whileTap: "press" })}
      transition={spring.snappy}
      className={ACTION}
    >
      {children}
    </motion.button>
  );
}

function AskBar({
  leadName,
  identicon,
  surface,
  still,
  onAsk,
  onClose,
}: {
  readonly leadName: string;
  readonly identicon: ReactNode;
  readonly surface: ReactNode;
  readonly still: boolean;
  readonly onAsk: (instruction: string) => void;
  readonly onClose: (reason: "sent" | "blurred" | "escaped") => void;
}) {
  const [change, setChange] = useState("");
  const instruction = change.trim();
  const ready = instruction !== "";

  return (
    <form
      className="relative flex h-full items-center gap-2.5 pr-1 pl-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        onAsk(instruction);
        onClose("sent");
      }}
    >
      {surface}
      {identicon}
      <motion.input
        type="text"
        aria-label={`Ask ${leadName} to edit`}
        autoFocus
        initial={still ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={AFTER_GLIDE}
        className="relative min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-muted"
        onBlur={() => {
          if (change === "") onClose("blurred");
        }}
        onChange={(event) => setChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose("escaped");
        }}
        placeholder="What should change?"
        value={change}
      />
      <motion.button
        type="submit"
        tabIndex={0}
        aria-label="Send"
        disabled={!ready}
        initial={false}
        animate={{ scale: ready || still ? 1 : 0.86 }}
        {...(still ? {} : { whileTap: { scale: 0.88 } })}
        transition={spring.smooth}
        className={cn(
          "relative grid size-7 shrink-0 place-items-center rounded-full outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
          ready
            ? "cursor-pointer bg-primary text-on-primary hover:opacity-90"
            : "cursor-default bg-fg/8 text-fg-faint",
        )}
      >
        <Icon icon={ArrowUpIcon} className="size-4" />
      </motion.button>
    </form>
  );
}

type AskState = "untouched" | "open" | "dismissed" | "escaped";

/** One fixed-height bar: edit or ask, the ask prompt, or cancel and save while editing. */
export function SkillEditFooter({
  leadAgent,
  editing,
  saving,
  onEdit,
  onAsk,
  onCancel,
  onSave,
}: {
  readonly leadAgent: Agent | null;
  readonly editing: boolean;
  readonly saving: boolean;
  readonly onEdit: () => void;
  readonly onAsk: (instruction: string) => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}) {
  const [ask, setAsk] = useState<AskState>("untouched");
  const still = useReducedMotion() === true || isSoftwareRenderer();
  const scope = useId();
  const leadName = leadAgent?.name ?? "an agent";
  const mode = editing ? "editing" : ask === "open" ? "asking" : "idle";
  const glide = (part: string) =>
    still ? {} : { layoutId: `${scope}${part}`, layoutDependency: mode };

  const startEditing = () => {
    setAsk("untouched");
    onEdit();
  };

  const askSurface = (className: string) => (
    <motion.span
      aria-hidden
      {...glide("surface")}
      transition={spring.smooth}
      style={{ borderRadius: SURFACE_RADIUS_PX }}
      className={className}
    />
  );
  const identicon = leadAgent !== null && (
    <motion.span
      {...glide("identicon")}
      transition={spring.smooth}
      className="relative size-4 shrink-0"
    >
      <motion.span variants={PERK} transition={spring.smooth} className="block size-4">
        <BotIdenticon avatar={botAvatarFor(leadAgent)} size="sm" className="size-4" />
      </motion.span>
    </motion.span>
  );

  return (
    <footer className="relative mt-4 h-9 shrink-0">
      <AnimatePresence initial={false}>
        {mode === "idle" && (
          <motion.div key="idle" {...SWAP} className={PAIR}>
            <motion.div
              className="grid min-w-0"
              initial={ask === "untouched" || still ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={AFTER_GLIDE}
            >
              <ActionButton still={still} disabled={saving} onClick={startEditing}>
                <span aria-hidden className={cn(ACTION_SURFACE, "rounded-[0.625rem]")} />
                <motion.span variants={NUDGE} transition={spring.smooth} className="relative">
                  <Icon icon={EditOneIcon} className="size-[0.9375rem]" />
                </motion.span>
                <span className="relative">Edit</span>
              </ActionButton>
            </motion.div>
            <ActionButton
              still={still}
              disabled={saving}
              autoFocus={ask === "escaped"}
              onClick={() => setAsk("open")}
            >
              {askSurface(ACTION_SURFACE)}
              {identicon}
              <span className="relative truncate">Ask {leadName} to edit</span>
            </ActionButton>
          </motion.div>
        )}
        {mode === "asking" && (
          <motion.div key="asking" {...SWAP} className="absolute inset-0">
            <AskBar
              leadName={leadName}
              identicon={identicon}
              surface={askSurface(
                "absolute inset-0 bg-composer in-data-[appearance=light]:bg-fg/6",
              )}
              still={still}
              onAsk={onAsk}
              onClose={(reason) => setAsk(reason === "escaped" ? "escaped" : "dismissed")}
            />
          </motion.div>
        )}
        {mode === "editing" && (
          <motion.div key="editing" {...SWAP} className={PAIR}>
            <Button
              variant="ghost"
              disabled={saving}
              className="h-full w-full rounded-[0.625rem] bg-fg/[0.06] text-label hover:bg-fg/10"
              onClick={onCancel}
            >
              Cancel
            </Button>
            <Button
              variant="keycap"
              disabled={saving}
              className="h-full w-full rounded-[0.625rem] text-label"
              onClick={onSave}
            >
              {saving ? "Saving…" : "Save"}
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </footer>
  );
}
