/** The `?turnId=` a search hit opens a conversation with, so the view can jump to that turn. */
export interface TurnSearch {
  readonly turnId?: string;
}

export const parseTurnSearch = (search: Record<string, unknown>): TurnSearch => {
  const turnId = search["turnId"];
  return typeof turnId === "string" && turnId.length > 0 ? { turnId } : {};
};
