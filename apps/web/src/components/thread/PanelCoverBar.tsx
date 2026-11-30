import { QuestionCircle as QuestionCircleIcon, X as XIcon } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useThreadPanel } from "./panelContext.ts";

const TOUCH = "after:absolute after:inset-x-0 after:-inset-y-2";

export function PanelCoverBar() {
  const { layout, title, inputNeeded, onClose, onRevealInput } = useThreadPanel();
  if (layout !== "cover") return null;
  return (
    <div
      data-panel-bar=""
      className="box-content flex h-11 shrink-0 items-center gap-1.5 border-b border-line pr-1.5 pl-4"
    >
      <h2 className="min-w-0 flex-1 truncate text-label font-medium text-fg">{title}</h2>
      {inputNeeded && (
        <Button
          variant="secondary"
          size="md"
          morphWidth={false}
          onClick={onRevealInput}
          className={`text-input ${TOUCH}`}
        >
          <Icon icon={QuestionCircleIcon} />
          Input needed
        </Button>
      )}
      <Button
        variant="ghost"
        size="md"
        morphWidth={false}
        aria-label="Close panel"
        tooltip={false}
        onClick={onClose}
        className={`min-w-11 ${TOUCH}`}
      >
        <Icon icon={XIcon} />
        Close
      </Button>
    </div>
  );
}
