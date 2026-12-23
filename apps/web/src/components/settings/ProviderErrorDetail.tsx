import { cn } from "@/lib/utils";

/** Server and CLI messages can be long and unbroken, so they wrap anywhere and scroll past a few lines. */
export function ProviderErrorDetail({
  message,
  className,
}: {
  readonly message: string;
  readonly className?: string;
}) {
  return (
    <p
      className={cn(
        "max-h-40 overflow-y-auto rounded-control bg-fg/[0.045] px-3 py-2 text-label leading-5 wrap-anywhere whitespace-pre-line text-fg-secondary select-text",
        className,
      )}
    >
      {message}
    </p>
  );
}
