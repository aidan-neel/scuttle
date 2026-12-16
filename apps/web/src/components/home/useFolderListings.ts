import { describeApiError, type Resource, resourceValue } from "@scuttle/client-runtime";
import type { DirectoryEntry, DirectoryListing } from "@scuttle/contracts";
import { useEffect } from "react";
import {
  createResourceCache,
  type ResourceCache,
  useResourceEntries,
} from "@/lib/resourceCache.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";

export type FolderListing =
  | { readonly kind: "loading" }
  | { readonly kind: "loaded"; readonly entries: ReadonlyArray<DirectoryEntry> }
  | { readonly kind: "failed"; readonly message: string };

export type FolderListings = Readonly<Record<string, FolderListing>>;

export type FileSearch =
  | { readonly kind: "off" }
  | { readonly kind: "pending"; readonly dir: string }
  | {
      readonly kind: "ready";
      readonly name: string;
      readonly entries: ReadonlyArray<DirectoryEntry>;
    };

const UNSAFE_SEGMENTS = new Set(["", ".", ".."]);

export function resolveFileSearch(
  filesRoot: string | undefined,
  query: string,
  listings: FolderListings,
): FileSearch {
  if (filesRoot === undefined || query.length === 0) return { kind: "off" };
  const segments = query.split(/[/\\]/);
  const name = segments.pop() ?? "";
  if (segments.some((segment) => UNSAFE_SEGMENTS.has(segment))) return { kind: "off" };

  let dir = filesRoot;
  for (const segment of segments) {
    const listing = listings[dir];
    if (listing === undefined || listing.kind === "loading") return { kind: "pending", dir };
    if (listing.kind === "failed") return { kind: "ready", name, entries: [] };
    const child = listing.entries.find(
      (entry) => entry.kind === "directory" && entry.name === segment,
    );
    if (child === undefined) return { kind: "ready", name, entries: [] };
    dir = child.path;
  }

  const listing = listings[dir];
  if (listing === undefined || listing.kind === "loading") return { kind: "pending", dir };

  return { kind: "ready", name, entries: listing.kind === "loaded" ? listing.entries : [] };
}

type ListDirectory = ReturnType<typeof useWorkspaceActions>["listDirectory"];

export const BROWSE_HOME_KEY = "~home";

const createListingCache = (listDirectory: ListDirectory) =>
  createResourceCache<ReadonlyArray<DirectoryEntry>>({
    fetch: async (dir) => (await listDirectory(dir, { includeFiles: true })).entries,
    describeError: (error) => (error instanceof Error ? error.message : "Could not list files."),
  });

const createBrowseCache = (listDirectory: ListDirectory) =>
  createResourceCache<DirectoryListing>({
    fetch: (key) => listDirectory(key === BROWSE_HOME_KEY ? undefined : key),
    describeError: (error) => describeApiError(error, "Couldn’t open this folder."),
  });

const memoPerLister = <V>(make: (listDirectory: ListDirectory) => ResourceCache<V>) => {
  const caches = new WeakMap<ListDirectory, ResourceCache<V>>();

  return (listDirectory: ListDirectory): ResourceCache<V> => {
    const known = caches.get(listDirectory);
    if (known !== undefined) return known;
    const created = make(listDirectory);
    caches.set(listDirectory, created);

    return created;
  };
};

/** Listings survive remounts: one cache per workspace `listDirectory`, which is stable per app. */
export const folderListingCache = memoPerLister(createListingCache);

/** Directory listings behind the add-project browser, keyed by path or `HOME_KEY`. */
export const browseListingCache = memoPerLister(createBrowseCache);

const warmCache = <V>(cache: ResourceCache<V>, key: string) => {
  if (resourceValue(cache.get(key)) === undefined) cache.refresh(key);
};

let boundLister: WeakRef<ListDirectory> | undefined;

export const warmFolderListing = (listDirectory: ListDirectory, dir: string) => {
  boundLister = new WeakRef(listDirectory);
  warmCache(folderListingCache(listDirectory), dir);
};

/** Warms with the lister last seen by a warm call or a mounted listing hook, for tree-free callers. */
export const warmBoundFolderListing = (dir: string) => {
  const listDirectory = boundLister?.deref();
  if (listDirectory) warmFolderListing(listDirectory, dir);
};

export const clearFolderListings = (listDirectory: ListDirectory) => {
  const cache = folderListingCache(listDirectory);
  for (const dir of cache.entries().keys()) cache.evict(dir);
};

export const warmHomeListing = (listDirectory: ListDirectory) =>
  warmCache(browseListingCache(listDirectory), BROWSE_HOME_KEY);

const toListing = (state: Resource<ReadonlyArray<DirectoryEntry>>): FolderListing => {
  const entries = resourceValue(state);
  if (entries !== undefined) return { kind: "loaded", entries };

  return state.kind === "failed" ? { kind: "failed", message: state.error } : { kind: "loading" };
};

/**
 * Folder listings for file search, cached across mounts: reopening the menu shows a folder listed
 * before at once and refreshes it in the background.
 */
export function useFolderListings(
  enabled: boolean,
  wantedDir: (listings: FolderListings) => string | null,
): FolderListings {
  const { listDirectory } = useWorkspaceActions();
  const cache = folderListingCache(listDirectory);
  const snapshot = useResourceEntries(cache);
  const listings: FolderListings = Object.fromEntries(
    [...snapshot].map(([dir, state]) => [dir, toListing(state)]),
  );
  const wanted = enabled ? wantedDir(listings) : null;

  useEffect(() => {
    boundLister = new WeakRef(listDirectory);
  }, [listDirectory]);

  useEffect(() => {
    if (wanted !== null) cache.refresh(wanted);
  }, [cache, wanted]);

  return listings;
}
