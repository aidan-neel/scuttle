import { Button } from "@/components/ui/Button.tsx";
import { WorkingDots } from "@/components/captains/primitives";
import { cn } from "@/lib/utils";

export type PaneLoad<Value> =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly onRetry: () => void }
  | { readonly kind: "ready"; readonly value: Value };

const NOTICE = "flex items-center justify-center gap-2 px-4 py-8 text-button text-fg-muted";

export function PaneLoading({ className }: { readonly className?: string }) {
  return (
    <div role="status" className={cn(NOTICE, className)}>
      <WorkingDots />
      Loading
    </div>
  );
}

export function PaneFailed({
  onRetry,
  className,
}: {
  readonly onRetry: () => void;
  readonly className?: string;
}) {
  return (
    <div role="alert" className={cn(NOTICE, className)}>
      Couldn't load
      <Button size="sm" variant="secondary" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

export function PaneEmpty({
  label,
  className,
}: {
  readonly label: string;
  readonly className?: string;
}) {
  return <p className={cn(NOTICE, className)}>{label}</p>;
}
