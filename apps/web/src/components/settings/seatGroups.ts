import {
  type ModelSelection,
  type ProviderSnapshot,
  REVIEW_LIMITS,
  reviewVendor,
} from "@scuttle/contracts";

export type SeatGroup = keyof typeof REVIEW_LIMITS;
export type Seats = ReadonlyArray<ModelSelection>;

export const pickNextSeat = (
  providers: ReadonlyArray<ProviderSnapshot>,
  existing: Seats,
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

export const moveSeat = (seats: Seats, index: number, offset: number): Seats => {
  const next = [...seats];
  const [item] = next.splice(index, 1);
  if (!item) return seats;
  next.splice(index + offset, 0, item);
  return next;
};
