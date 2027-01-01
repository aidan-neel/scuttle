import { Popover } from "@base-ui/react/popover";
import { Cog as SettingsIcon } from "@mynaui/icons-react";
import type { ReviewSettings, UpdateReviewSettingsInput } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { settingsGroupAnchor } from "@/components/settings/sections.ts";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { ChoiceList } from "@/components/ui/ChoiceList.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { POPUP_SURFACE_CLASS } from "@/components/ui/popupSurface.ts";
import { Switch } from "@/components/ui/Switch.tsx";
import { cn } from "@/lib/utils.ts";
import { OptionalModelPicker } from "./OptionalModelPicker.tsx";
import { MODE_DESCRIPTION, MODE_LABEL, REVIEW_MODES } from "./reviewModel.ts";
import { checkResultLabel } from "./reviewSettingsPatch.ts";
import { useReviewStore, useReviewTask } from "./useReviews.ts";

const MODE_CHOICES = REVIEW_MODES.map((value) => ({
  value,
  name: MODE_LABEL[value],
  description: MODE_DESCRIPTION[value],
}));

/** `null` until the first check, and again once the next one starts. */
export function useAutoReviewCheck() {
  const store = useReviewStore();
  const task = useReviewTask();
  const [result, setResult] = useState<string | null>(null);

  const check = () => {
    setResult(null);
    void task.run("check", "Could not check for changes.", async () => {
      const checked = await store.checkNow();
      setResult(checkResultLabel(checked.queuedReviews.length, checked.checkedProjects));
    });
  };

  return { check, checking: task.pending !== null, result, error: task.error };
}

interface AutoReviewProps {
  readonly settings: ReviewSettings;
  readonly onUpdate: (patch: UpdateReviewSettingsInput) => void;
}

function AutoReviewOptions({ settings, onUpdate }: AutoReviewProps) {
  const { check, checking, result, error } = useAutoReviewCheck();
  const feedback = error ?? result;

  return (
    <>
      <ChoiceList
        label="Review mode"
        value={settings.mode}
        options={MODE_CHOICES}
        onValueChange={(mode) => onUpdate({ mode })}
        nameClassName="w-10"
      />
      <div className="mt-2 flex h-9 items-center justify-between gap-3 pl-3">
        <span className="text-body text-fg">Model</span>
        <OptionalModelPicker
          selection={settings.modelSelection}
          fallback="Default model"
          side="bottom"
          onChange={(modelSelection) => onUpdate({ modelSelection })}
        />
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <Link
          to="/settings/$section"
          params={{ section: "reviews" }}
          hash={settingsGroupAnchor("reviews", "auto-review")}
          tabIndex={0}
          className={buttonClass("ghost", "md", "px-3")}
        >
          Review settings
        </Link>
        {settings.autoReviewEnabled && (
          <Button
            variant="ghost"
            size="md"
            disabled={checking}
            focusableWhenDisabled
            onClick={check}
            className="min-w-[5.75rem]"
          >
            {checking ? <DotSpinner variant="working" label="Checking" /> : "Check now"}
          </Button>
        )}
      </div>
      {feedback !== null && (
        <p
          role="status"
          className={cn(
            "px-3 pt-1 pb-1.5 text-label text-pretty",
            error === null ? "text-fg-muted" : "text-danger",
          )}
        >
          {feedback}
        </p>
      )}
    </>
  );
}

export function AutoReviewBar({
  settings,
  saveError,
  onUpdate,
}: AutoReviewProps & { readonly saveError: string | null }) {
  return (
    <section aria-label="Auto-review" className="px-5 pb-1">
      <div className="flex h-9 items-center justify-between gap-4">
        <label className="flex cursor-pointer items-center gap-2.5 text-body text-fg">
          <Switch
            checked={settings.autoReviewEnabled}
            aria-label="Auto-review"
            onCheckedChange={(autoReviewEnabled) => onUpdate({ autoReviewEnabled })}
          />
          Auto-review
        </label>
        <Popover.Root>
          <Popover.Trigger
            tabIndex={0}
            aria-label={`Auto-review options, ${MODE_LABEL[settings.mode]}`}
            data-auto-review-config=""
            className={buttonClass(
              "ghost",
              "md",
              "-mr-2 text-fg-muted data-popup-open:bg-(--wash) data-popup-open:text-fg",
            )}
          >
            {MODE_LABEL[settings.mode]}
            <Icon icon={SettingsIcon} className="size-4" />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner align="end" sideOffset={6} className="z-50 outline-none">
              <Popover.Popup
                aria-label="Auto-review options"
                className={cn(
                  POPUP_SURFACE_CLASS,
                  "max-h-(--available-height) w-[min(23rem,calc(100vw-1.5rem))] overflow-y-auto p-2",
                )}
              >
                <AutoReviewOptions settings={settings} onUpdate={onUpdate} />
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>
      {saveError !== null && (
        <p role="alert" className="pb-1.5 text-label text-danger">
          {saveError}
        </p>
      )}
    </section>
  );
}
