import { useState } from "react";
import { REVIEW_LIMITS, reviewGroupError, reviewVendor } from "@scuttle/contracts";
import type { ModelSelection, ModelTierSource, ProviderSnapshot } from "@scuttle/contracts";
import { RolePicker } from "./RolePicker.tsx";
import { Button } from "@/components/ui/Button.tsx";
import type { StackScopeKind } from "./ModelStackSection.tsx";

const pickNextSeat = (
  providers: ReadonlyArray<ProviderSnapshot>,
  existing: ReadonlyArray<ModelSelection>,
  fallback: ModelSelection,
): ModelSelection => {
  const usedKinds = new Set(existing.map(reviewVendor));
  const ready = providers.filter((p) => p.enabled && p.status === "ready" && p.models.length > 0);
  const candidate =
    ready.find(
      (p) =>
        !usedKinds.has(
          reviewVendor({
            providerId: p.id,
            providerKind: p.kind,
            model: p.defaultModel ?? p.models[0]?.slug ?? "",
          }),
        ),
    ) ?? ready[0];
  const model =
    candidate?.models.find((m) => m.slug === candidate.defaultModel) ??
    candidate?.models.find((m) => m.isDefault) ??
    candidate?.models[0];
  if (!candidate || !model) return fallback;
  const effort = model.defaultEffort ?? model.efforts[0];
  return {
    providerId: candidate.id,
    providerKind: candidate.kind,
    model: model.slug,
    ...(effort ? { effort } : {}),
  };
};

export const inheritedSourceLabel = (
  source: ModelTierSource,
  scopeKind: StackScopeKind,
  projectName?: string,
): string | null => {
  if (source === scopeKind) return null;
  if (source === "global") return "Global";
  if (source === "project") return projectName ?? "Project";
  return "Bot";
};

export function SeatGroupRow({
  group,
  title,
  description,
  seats,
  source,
  scopeKind,
  projectName,
  overridden,
  providers,
  fallbackSelection,
  onChange,
  onReset,
}: {
  readonly group: keyof typeof REVIEW_LIMITS;
  readonly title: string;
  readonly description: string;
  readonly seats: ReadonlyArray<ModelSelection>;
  readonly source: ModelTierSource | null;
  readonly scopeKind: StackScopeKind;
  readonly projectName: string | undefined;
  readonly overridden: boolean;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly fallbackSelection: ModelSelection;
  readonly onChange: (next: ReadonlyArray<ModelSelection>) => void;
  readonly onReset: () => void;
}) {
  const badge = source === null ? null : inheritedSourceLabel(source, scopeKind, projectName);
  const [draft, setDraft] = useState<ReadonlyArray<ModelSelection> | null>(null);
  const { max } = REVIEW_LIMITS[group];
  const error = draft && reviewGroupError(group, draft);

  function move(index: number, offset: number) {
    if (!draft) return;
    const next = [...draft];
    const [item] = next.splice(index, 1);
    if (!item) return;
    next.splice(index + offset, 0, item);
    setDraft(next);
  }

  return (
    <div className="space-y-2 px-4 py-2.5">
      <div className="flex items-center gap-3">
        <span className="w-20 shrink-0 text-body font-medium text-fg">{title}</span>
        <span
          className="min-w-0 flex-1 truncate text-label text-fg-muted"
          title={seats.map((s) => s.model).join(", ")}
        >
          {seats.length
            ? seats
                .map(
                  (s) =>
                    providers
                      .find((p) => p.id === s.providerId)
                      ?.models.find((m) => m.slug === s.model)?.name ?? s.model,
                )
                .join("  /  ")
            : description}
        </span>
        {badge && <span className="text-meta text-fg-muted">{badge}</span>}
        {!draft && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={"Edit " + title}
            onClick={() => setDraft(seats)}
          >
            {seats.length ? "Edit" : "Set up"}
          </Button>
        )}
      </div>
      {draft && (
        <>
          <div className="text-label text-fg-muted">
            {description}. Put your preferred reviewer first.
            {badge ? " Saving creates an override here." : ""}
          </div>
          {draft.map((seat, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2">
              <span className="text-meta text-fg-muted">{index + 1}</span>
              <RolePicker
                label={title + " seat " + (index + 1)}
                selection={seat}
                providers={providers}
                onChange={(next) => setDraft(draft.with(index, next))}
              />
              <div className="ml-auto flex items-center">
                <Button variant="ghost" size="sm" disabled={!index} onClick={() => move(index, -1)}>
                  Up
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={index === draft.length - 1}
                  onClick={() => move(index, 1)}
                >
                  Down
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDraft(draft.filter((_, i) => i !== index))}
                >
                  Remove
                </Button>
              </div>
            </div>
          ))}
          {error && (
            <p role="status" className="text-label text-fg-muted">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={draft.length >= max}
              onClick={() =>
                setDraft([...draft, pickNextSeat(providers, draft, fallbackSelection)])
              }
            >
              Add seat
            </Button>
            {overridden && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  onReset();
                  setDraft(null);
                }}
              >
                {scopeKind === "global" ? "Clear group" : "Reset override"}
              </Button>
            )}
            <span className="flex-1" />
            <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!!error}
              onClick={() => {
                onChange(draft);
                setDraft(null);
              }}
            >
              Save
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
