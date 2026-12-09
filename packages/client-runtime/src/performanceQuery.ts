import type { ModelPerfQueryInput } from "@scuttle/contracts";

export const performanceQueryString = (query: ModelPerfQueryInput | undefined): string => {
  const qs = new URLSearchParams();
  if (query?.model) qs.set("model", query.model);
  if (query?.providerId) qs.set("providerId", query.providerId);
  if (query?.category) qs.set("category", query.category);
  if (query?.days !== undefined) qs.set("days", String(query.days));
  if (query?.limit !== undefined) qs.set("limit", String(query.limit));
  return qs.size > 0 ? `?${qs.toString()}` : "";
};
