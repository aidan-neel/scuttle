import type { ReviewSettings, UpdateReviewSettingsInput } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { settingsGroupAnchor } from "@/components/settings/sections.ts";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { modelLabel } from "@/lib/modelName.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { MODE_LABEL, MODE_OPTIONS } from "./reviewModel.ts";
import { checkResultLabel } from "./reviewSettingsPatch.ts";
import { useReviewStore, useReviewTask } from "./useReviews.ts";

const REVIEW_SETTINGS = {
  to: "/settings/$section",
  params: { section: "reviews" },
} as const;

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

export function AutoReviewPill({ settings }: { readonly settings: ReviewSettings }) {
  const on = settings.autoReviewEnabled;
  return (
    <Link
      {...REVIEW_SETTINGS}
      hash={settingsGroupAnchor("reviews", "auto-review")}
      tabIndex={0}
      className="desktop-no-drag hidden h-7 shrink-0 items-center gap-2 rounded-control px-2.5 text-label whitespace-nowrap text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus @min-[52rem]/reviews:flex"
    >
      <StatusDot on={on} />
      {on ? `Auto-review on, ${MODE_LABEL[settings.mode]}` : "Auto-review off"}
    </Link>
  );
}

function StatusDot({ on }: { readonly on: boolean }) {
  return (
    <span
      aria-hidden
      className={cn("size-1.5 shrink-0 rounded-full", on ? "bg-success" : "bg-fg-faint")}
    />
  );
}

function OffBar({
  settings,
  onUpdate,
}: {
  readonly settings: ReviewSettings;
  readonly onUpdate: (patch: UpdateReviewSettingsInput) => void;
}) {
  const providers = useWorkspaceSelector((state) => state.providers);

  return (
    <>
      <label className="flex h-8 cursor-pointer items-center gap-2.5 text-body font-medium text-fg">
        <Switch
          checked={false}
          aria-label="Turn Auto-Review On"
          onCheckedChange={() => onUpdate({ autoReviewEnabled: true })}
        />
        Turn Auto-Review On
      </label>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <SegmentedControl
          label="Review mode"
          size="lg"
          value={settings.mode}
          options={MODE_OPTIONS}
          onValueChange={(mode) => onUpdate({ mode })}
        />
        <ModelPicker
          providers={providers}
          selection={settings.modelSelection}
          onChange={(modelSelection) => onUpdate({ modelSelection })}
          placeholder="Default model"
          variant="field"
          side="bottom"
        />
        <Link {...REVIEW_SETTINGS} tabIndex={0} className={buttonClass("ghost", "lg")}>
          Configure
        </Link>
      </div>
    </>
  );
}

function OnBar({ settings }: { readonly settings: ReviewSettings }) {
  const providers = useWorkspaceSelector((state) => state.providers);
  const { check, checking, result, error } = useAutoReviewCheck();
  const model =
    settings.modelSelection === null
      ? "the default model"
      : modelLabel(providers, settings.modelSelection.model);
  const feedback = error ?? result;

  return (
    <>
      <span className="flex h-8 min-w-0 flex-1 basis-40 items-center gap-2.5 text-body">
        <StatusDot on />
        <span
          className={cn(
            "shrink-0 font-medium text-fg",
            feedback !== null && "hidden @min-[30rem]/reviews:inline",
          )}
        >
          Auto-review is on
        </span>
        <span
          className={cn(
            "hidden min-w-0 truncate text-label text-fg-muted @min-[44rem]/reviews:inline",
            feedback === null && "@min-[30rem]/reviews:inline",
          )}
        >
          {MODE_LABEL[settings.mode]}
          <span className="hidden @min-[44rem]/reviews:inline"> with {model}</span>
        </span>
        <Tooltip content={error}>
          <span
            role="status"
            className={cn(
              "min-w-0 truncate text-label",
              error === null ? "text-fg-muted" : "text-danger",
            )}
          >
            {feedback}
          </span>
        </Tooltip>
      </span>
      <div className="flex min-w-0 items-center gap-1">
        <Button
          variant="ghost"
          size="lg"
          disabled={checking}
          focusableWhenDisabled
          onClick={check}
          className="min-w-[6.25rem]"
        >
          {checking ? <DotSpinner variant="working" label="Checking" /> : "Check now"}
        </Button>
        <Link {...REVIEW_SETTINGS} tabIndex={0} className={buttonClass("ghost", "lg")}>
          Settings
        </Link>
      </div>
    </>
  );
}

export function AutoReviewBar({
  settings,
  saveError,
  onUpdate,
}: {
  readonly settings: ReviewSettings;
  readonly saveError: string | null;
  readonly onUpdate: (patch: UpdateReviewSettingsInput) => void;
}) {
  return (
    <section aria-label="Auto-review" className="px-3 pt-1 pb-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-card bg-panel py-2 pr-2 pl-3.5">
        {settings.autoReviewEnabled ? (
          <OnBar settings={settings} />
        ) : (
          <OffBar settings={settings} onUpdate={onUpdate} />
        )}
      </div>
      {saveError !== null && (
        <p role="alert" className="px-3.5 pt-2 text-label text-danger">
          {saveError}
        </p>
      )}
    </section>
  );
}
