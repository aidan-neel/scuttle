/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { DirectoryListing } from "@scuttle/contracts";
import {
  browseListingCache,
  BROWSE_HOME_KEY,
  clearFolderListings,
  folderListingCache,
  warmFolderListing,
  warmHomeListing,
} from "../../../src/components/home/useFolderListings.ts";

type Lister = Parameters<typeof folderListingCache>[0];

const makeLister = () => {
  const requested: Array<string | undefined> = [];
  const listDirectory: Lister = async (dir) => {
    requested.push(dir);
    const listing: DirectoryListing = { path: dir ?? "/home/me", parentPath: null, entries: [] };

    return listing;
  };

  return { listDirectory, requested };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("folder listing caches", () => {
  test("share one cache per lister, so a remount sees listings fetched before", async () => {
    const { listDirectory } = makeLister();

    expect(folderListingCache(listDirectory)).toBe(folderListingCache(listDirectory));
    expect(browseListingCache(listDirectory)).toBe(browseListingCache(listDirectory));
    expect(folderListingCache(makeLister().listDirectory)).not.toBe(
      folderListingCache(listDirectory),
    );
  });

  test("warming fetches a folder once and skips one already listed", async () => {
    const { listDirectory, requested } = makeLister();

    warmFolderListing(listDirectory, "/repo");
    await flush();
    warmFolderListing(listDirectory, "/repo");
    await flush();

    expect(requested).toEqual(["/repo"]);
  });

  test("warms the home listing under its own key", async () => {
    const { listDirectory, requested } = makeLister();

    warmHomeListing(listDirectory);
    await flush();
    warmHomeListing(listDirectory);
    await flush();

    expect(requested).toEqual([undefined]);
    expect(browseListingCache(listDirectory).get(BROWSE_HOME_KEY).kind).toBe("ready");
  });

  test("clearing drops every listing so a test starts cold", async () => {
    const { listDirectory, requested } = makeLister();
    warmFolderListing(listDirectory, "/repo");
    await flush();

    clearFolderListings(listDirectory);
    warmFolderListing(listDirectory, "/repo");
    await flush();

    expect(requested).toEqual(["/repo", "/repo"]);
  });
});
