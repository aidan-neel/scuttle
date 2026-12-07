import { Refresh as RefreshIcon } from "@mynaui/icons-react";
import { type Feedback, FeedbackLine } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { SettingsRow } from "./primitives.tsx";

export function CloudFeedbackRow({ feedback }: { readonly feedback: Feedback }) {
  if (feedback === null) return null;

  return (
    <div className="px-3 py-2.5">
      <FeedbackLine feedback={feedback} />
    </div>
  );
}

export function CloudUnavailableRow({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry: () => void;
}) {
  return (
    <SettingsRow
      title="Scuttle Connect is unavailable"
      description={message}
      control={
        <Button variant="ghost" size="sm" onClick={onRetry}>
          <Icon icon={RefreshIcon} />
          Retry
        </Button>
      }
    />
  );
}
