import type { ThreadTurn, TurnMessageVersion } from "@scuttle/contracts";
import { MessageVersionBar } from "../steering/index.ts";
import { useMessageVersions } from "../workApi.ts";

export function LiveMessageVersions({
  turn,
  enabled,
  shown,
  onShow,
}: {
  readonly turn: ThreadTurn;
  /** Holds the request back until someone points at the message. */
  readonly enabled: boolean;
  readonly shown: TurnMessageVersion | null;
  readonly onShow: (version: TurnMessageVersion) => void;
}) {
  const load = useMessageVersions(turn.id, enabled);
  return (
    <MessageVersionBar
      versions={load.kind === "ready" ? load.value : []}
      activeId={shown?.id ?? null}
      onSelect={onShow}
      className="shrink-0"
    />
  );
}
