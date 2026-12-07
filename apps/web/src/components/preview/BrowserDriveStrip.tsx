import { Button } from "@/components/ui/Button.tsx";
import { cn } from "@/lib/utils.ts";
import { type BrowserActivity, type BrowserDriver, describeEvent } from "./browserActivity.ts";

const DRIVER_DOT: Record<BrowserDriver["kind"], string> = {
  agent: "bg-claude",
  you: "bg-primary",
  idle: "bg-fg-faint",
};

const headline = (driver: BrowserDriver) => {
  if (driver.kind === "you") return "You're driving";
  return driver.kind === "agent" ? `${driver.name} is driving` : `${driver.name} is idle`;
};

const lastStep = (entry: BrowserActivity | undefined) => {
  if (entry === undefined) return null;
  const { verb, subject } = describeEvent(entry.event);
  return subject === null ? verb : `${verb} ${subject}`;
};

interface BrowserDriveStripProps {
  readonly driver: BrowserDriver;
  readonly latest: BrowserActivity | undefined;
  readonly errorCount: number;
  readonly onTakeOver: () => void;
  readonly onHandBack: () => void;
  readonly onShowConsole: () => void;
}

export function BrowserDriveStrip({
  driver,
  latest,
  errorCount,
  onTakeOver,
  onHandBack,
  onShowConsole,
}: BrowserDriveStripProps) {
  const step = lastStep(latest);

  return (
    <div
      role="group"
      aria-label="Browser control"
      className="mx-3 my-2 flex h-11 shrink-0 items-center gap-2.5 rounded-card border border-edge bg-panel pr-1.5 pl-3"
    >
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DRIVER_DOT[driver.kind])} />
      <span aria-live="polite" className="shrink-0 text-label font-medium text-fg">
        {headline(driver)}
      </span>
      {step !== null && (
        <span className="min-w-0 truncate text-label text-fg-muted @max-[30rem]/browser:hidden">
          {step}
        </span>
      )}
      <button
        type="button"
        tabIndex={0}
        onClick={onShowConsole}
        className="ml-auto flex shrink-0 cursor-pointer items-center gap-1.5 rounded-chip px-1.5 py-1 text-label text-fg-secondary outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
      >
        <span
          aria-hidden
          className={cn("size-1.5 rounded-full", errorCount > 0 ? "bg-danger" : "bg-success")}
        />
        <span className="tabular-nums">
          {errorCount} console {errorCount === 1 ? "error" : "errors"}
        </span>
      </button>
      {driver.kind === "agent" && (
        <Button variant="secondary" size="md" onClick={onTakeOver}>
          Take over
        </Button>
      )}
      {driver.kind === "you" && (
        <Button variant="ghost" size="md" onClick={onHandBack}>
          Hand back
        </Button>
      )}
    </div>
  );
}
