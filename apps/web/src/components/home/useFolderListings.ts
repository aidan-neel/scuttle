import type { DirectoryEntry } from "@scuttle/contracts";
import { useEffect, useState } from "react";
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

export function useFolderListings(
  enabled: boolean,
  wantedDir: (listings: FolderListings) => string | null,
): FolderListings {
  const { listDirectory } = useWorkspaceActions();
  const [listings, setListings] = useState<FolderListings>({});
  if (!enabled && Object.keys(listings).length > 0) setListings({});
  const wanted = enabled ? wantedDir(listings) : null;
  const fetchDir = wanted !== null && !(wanted in listings) ? wanted : null;

  useEffect(() => {
    if (fetchDir === null) return;
    const settle = (listing: FolderListing) =>
      setListings((previous) => ({ ...previous, [fetchDir]: listing }));
    settle({ kind: "loading" });
    listDirectory(fetchDir, { includeFiles: true })
      .then((result) => settle({ kind: "loaded", entries: result.entries }))
      .catch((error: unknown) =>
        settle({
          kind: "failed",
          message: error instanceof Error ? error.message : "Could not list files.",
        }),
      );
  }, [fetchDir]);

  return listings;
}
