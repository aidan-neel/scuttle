import { type Resource, resourceValue } from "@scuttle/client-runtime";
import type { DirectoryEntry } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { createResourceCache, useResourceEntries } from "@/lib/resourceCache.ts";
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

const createListingCache = (listDirectory: ListDirectory) =>
  createResourceCache<ReadonlyArray<DirectoryEntry>>({
    fetch: async (dir) => (await listDirectory(dir, { includeFiles: true })).entries,
    describeError: (error) => (error instanceof Error ? error.message : "Could not list files."),
  });

const toListing = (state: Resource<ReadonlyArray<DirectoryEntry>>): FolderListing => {
  const entries = resourceValue(state);
  if (entries !== undefined) return { kind: "loaded", entries };

  return state.kind === "failed" ? { kind: "failed", message: state.error } : { kind: "loading" };
};

/**
 * Folder listings for file search, cached for the composer's lifetime: reopening the menu shows a
 * folder listed before at once and refreshes it in the background.
 */
export function useFolderListings(
  enabled: boolean,
  wantedDir: (listings: FolderListings) => string | null,
): FolderListings {
  const { listDirectory } = useWorkspaceActions();
  const [cache] = useState(() => createListingCache(listDirectory));
  const snapshot = useResourceEntries(cache);
  const listings: FolderListings = Object.fromEntries(
    [...snapshot].map(([dir, state]) => [dir, toListing(state)]),
  );
  const wanted = enabled ? wantedDir(listings) : null;

  useEffect(() => {
    if (wanted !== null) cache.refresh(wanted);
  }, [cache, wanted]);

  return listings;
}
