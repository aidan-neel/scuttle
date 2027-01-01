import { ThreadId } from "@scuttle/shared/ids";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type DragEvent, useState } from "react";

export const THREAD_DRAG_TYPE = "application/x-scuttle-thread";

const decodeIds = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.NonEmptyArray(ThreadId)));

export const startThreadDrag = (event: DragEvent, threadIds: ReadonlyArray<ThreadId>) => {
  event.dataTransfer.effectAllowed = "copyMove";
  event.dataTransfer.setData(THREAD_DRAG_TYPE, JSON.stringify(threadIds));
};

const carriesThreads = (event: DragEvent) => event.dataTransfer.types.includes(THREAD_DRAG_TYPE);

/** Makes an element accept dragged threads. */
export function useThreadDrop(onDrop: (threadIds: ReadonlyArray<ThreadId>) => void) {
  const [over, setOver] = useState(false);

  return {
    over,
    dropProps: {
      onDragOver: (event: DragEvent) => {
        if (!carriesThreads(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(true);
      },
      onDragLeave: (event: DragEvent) => {
        const { currentTarget, relatedTarget } = event;
        if (relatedTarget instanceof Node && currentTarget.contains(relatedTarget)) return;
        setOver(false);
      },
      onDrop: (event: DragEvent) => {
        setOver(false);
        if (!carriesThreads(event)) return;
        event.preventDefault();
        const ids = decodeIds(event.dataTransfer.getData(THREAD_DRAG_TYPE));
        if (Option.isSome(ids)) onDrop(ids.value);
      },
    },
  };
}
