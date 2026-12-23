import type { HarnessEvent } from "../providers/types.ts";

export const makeTurnToolContext = () => {
  const calls = new Map<string, { label: number; detail: number; output: number }>();
  let chars = 0;
  const record = (event: HarnessEvent) => {
    if (event.kind === "approval.requested") {
      chars += event.title.length + (event.description?.length ?? 0) + (event.command?.length ?? 0);
      return;
    }
    if (event.kind === "activity.started") {
      if (
        event.activityKind === "thinking" ||
        event.activityKind === "compaction" ||
        calls.has(event.key)
      )
        return;
      const call = { label: event.label.length, detail: event.detail?.length ?? 0, output: 0 };
      calls.set(event.key, call);
      chars += call.label + call.detail;
      return;
    }
    if (event.kind !== "activity.updated" && event.kind !== "activity.output") return;
    const call = calls.get(event.key);
    if (!call) return;
    chars -= call.label + call.detail + call.output;
    if (event.kind === "activity.updated") {
      call.label = event.label?.length ?? call.label;
      call.detail = event.detail?.length ?? call.detail;
      call.output = event.resultChars ?? call.output;
    } else {
      call.output = (event.mode === "append" ? call.output : 0) + event.text.length;
    }
    chars += call.label + call.detail + call.output;
  };
  return { record, chars: () => chars };
};
