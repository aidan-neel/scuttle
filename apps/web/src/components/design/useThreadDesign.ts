import type { DesignFile, DesignFileDetail, DesignPresence } from "@scuttle/contracts";
import { DesignFileId, isThreadId } from "@scuttle/shared/ids";
import { resourceValue } from "@scuttle/client-runtime";
import { useEffect, useState } from "react";
import { createLruCache } from "@/lib/lruCache.ts";
import { getPlatformApi, usePlatformEvents } from "@/lib/platformEvents.ts";
import { createResourceCache } from "@/lib/resourceCache.ts";
import {
  pickActiveFile,
  removeArtboard,
  removeComment,
  removeFile,
  sortFilesByRecent,
  upsertArtboard,
  upsertComment,
  upsertFile,
} from "./designCanvasModel.ts";

type LoadedDetail =
  | { readonly kind: "idle" }
  | { readonly kind: "ready"; readonly detail: DesignFileDetail }
  | { readonly kind: "error"; readonly fileId: DesignFileId; readonly message: string };

type DesignDetailState = LoadedDetail | { readonly kind: "loading" };

const IDLE: LoadedDetail = { kind: "idle" };
const LOADING: DesignDetailState = { kind: "loading" };

interface ThreadDesignState {
  readonly threadId: string;
  readonly files: ReadonlyArray<DesignFile>;
  readonly presence: DesignPresence | null;
  readonly detail: LoadedDetail;
}

const DETAIL_ERROR = "Couldn't load this design file. Check the server, then retry.";

const designDetails = createResourceCache<DesignFileDetail>({
  fetch: async (fileId) => (await getPlatformApi()).getDesignFile(DesignFileId.make(fileId)),
  describeError: () => DETAIL_ERROR,
  maxEntries: 16,
});

/** Starts loading a file's detail before it is picked, so switching files paints at once. */
export const warmDesignFile = (fileId: DesignFileId) => {
  if (resourceValue(designDetails.get(fileId)) === undefined) designDetails.refresh(fileId);
};

const designFilesCache = createLruCache<string, ReadonlyArray<DesignFile>>(64);

const initialState = (threadId: string): ThreadDesignState => ({
  threadId,
  files: designFilesCache.get(threadId) ?? [],
  presence: null,
  detail: IDLE,
});

const mapDetail = (
  state: ThreadDesignState,
  update: (detail: DesignFileDetail) => DesignFileDetail,
): ThreadDesignState =>
  state.detail.kind === "ready"
    ? { ...state, detail: { kind: "ready", detail: update(state.detail.detail) } }
    : state;

interface ThreadDesignOptions {
  readonly threadId: string;
  readonly preferredFileId: DesignFileId | null;
  readonly active: boolean;
  readonly onNewFile: (file: DesignFile) => void;
}

export function useThreadDesign({
  threadId,
  preferredFileId,
  active,
  onNewFile,
}: ThreadDesignOptions) {
  const [state, setState] = useState(() => initialState(threadId));
  const current = state.threadId === threadId ? state : initialState(threadId);
  if (state.threadId !== threadId) setState(current);
  const [reloadKey, setReloadKey] = useState(0);
  const validThread = isThreadId(threadId);

  useEffect(() => {
    if (!isThreadId(threadId)) return;
    let alive = true;
    void (async () => {
      try {
        const api = await getPlatformApi();
        const [files, presence] = await Promise.all([
          api.listDesignFiles({ threadId }),
          api.getDesignPresence(threadId),
        ]);
        const sorted = sortFilesByRecent(files);
        designFilesCache.set(threadId, sorted);
        if (!alive) return;
        setState((s) => (s.threadId === threadId ? { ...s, files: sorted, presence } : s));
      } catch {
        // Live design.* events still populate the list.
      }
    })();
    return () => {
      alive = false;
    };
  }, [threadId]);

  const activeFile = pickActiveFile(current.files, preferredFileId);
  const activeFileId = activeFile?.id ?? null;
  const shouldLoad = active && validThread && activeFileId !== null;

  useEffect(() => {
    if (!shouldLoad || activeFileId === null) return;
    let alive = true;
    designDetails.ensure(activeFileId).then(
      (detail) => {
        if (alive) setState((s) => ({ ...s, detail: { kind: "ready", detail } }));
      },
      () => {
        if (!alive) return;
        setState((s) => ({
          ...s,
          detail: { kind: "error", fileId: activeFileId, message: DETAIL_ERROR },
        }));
      },
    );
    return () => {
      alive = false;
    };
  }, [shouldLoad, activeFileId, reloadKey]);

  usePlatformEvents((event) => {
    switch (event.kind) {
      case "design.file.upserted": {
        if (event.file.threadId !== threadId) return;
        const known = current.files.some((f) => f.id === event.file.id);
        setState((s) => {
          const files = upsertFile(s.files, event.file);
          designFilesCache.set(threadId, files);
          return mapDetail({ ...s, files }, (d) =>
            d.file.id === event.file.id ? { ...d, file: event.file } : d,
          );
        });
        if (!known) onNewFile(event.file);
        const detail = current.detail;
        if (
          detail.kind === "ready" &&
          detail.detail.file.id === event.file.id &&
          event.file.pageCount !== undefined &&
          event.file.pageCount !== detail.detail.pages.length
        ) {
          designDetails.evict(event.file.id);
          setReloadKey((k) => k + 1);
        }
        return;
      }
      case "design.file.deleted":
        designDetails.evict(event.fileId);
        setState((s) => {
          const files = removeFile(s.files, event.fileId);
          if (s.threadId === threadId) designFilesCache.set(threadId, files);
          return {
            ...s,
            files,
            detail:
              s.detail.kind === "ready" && s.detail.detail.file.id === event.fileId
                ? IDLE
                : s.detail,
          };
        });
        return;
      case "design.artboard.upserted":
        setState((s) => mapDetail(s, (d) => upsertArtboard(d, event.artboard)));
        return;
      case "design.artboard.deleted":
        setState((s) =>
          mapDetail(s, (d) =>
            d.file.id === event.fileId ? removeArtboard(d, event.artboardId) : d,
          ),
        );
        return;
      case "design.selection.updated":
        setState((s) =>
          mapDetail(s, (d) =>
            d.file.id === event.selection.fileId ? { ...d, selection: event.selection } : d,
          ),
        );
        return;
      case "design.comment.upserted":
        setState((s) => mapDetail(s, (d) => upsertComment(d, event.comment)));
        return;
      case "design.comment.deleted":
        setState((s) =>
          mapDetail(s, (d) => (d.file.id === event.fileId ? removeComment(d, event.commentId) : d)),
        );
        return;
      case "design.presence.updated":
        if (event.presence.threadId === threadId) {
          setState((s) => ({ ...s, presence: event.presence }));
        }
        return;
      case "design.presence.cleared":
        if (event.threadId === threadId) setState((s) => ({ ...s, presence: null }));
        return;
      default:
        return;
    }
  });

  const loaded = current.detail;
  const cachedDetail = shouldLoad ? resourceValue(designDetails.get(activeFileId)) : undefined;
  const detail: DesignDetailState = !shouldLoad
    ? IDLE
    : loaded.kind === "ready" && loaded.detail.file.id === activeFileId
      ? loaded
      : loaded.kind === "error" && loaded.fileId === activeFileId
        ? loaded
        : cachedDetail === undefined
          ? LOADING
          : { kind: "ready", detail: cachedDetail };

  return {
    files: current.files,
    activeFile,
    detail,
    presence: current.presence,
    available: validThread,
    reload: () => {
      if (activeFileId !== null) designDetails.evict(activeFileId);
      setState((s) => ({ ...s, detail: IDLE }));
      setReloadKey((k) => k + 1);
    },
    updateDetail: (update: (detail: DesignFileDetail) => DesignFileDetail) =>
      setState((s) => mapDetail(s, update)),
    addFile: (created: DesignFileDetail) =>
      setState((s) => {
        const files = upsertFile(s.files, created.file);
        designFilesCache.set(s.threadId, files);
        return {
          ...s,
          files,
          detail: { kind: "ready", detail: created },
        };
      }),
  };
}

export type ThreadDesign = ReturnType<typeof useThreadDesign>;
