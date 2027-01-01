import type { ReviewDiffFile } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { hashHunkInput, type ParsedHunk, parseHunks } from "./hunkHash.ts";

export interface HunkHashes {
  /** Undefined until the hash is ready. */
  readonly hashOf: (hunk: ParsedHunk) => string | undefined;
  readonly failed: boolean;
}

const hashAll = async (
  files: ReadonlyArray<ReviewDiffFile>,
): Promise<ReadonlyMap<string, string>> => {
  const inputs = new Set(
    files.flatMap((file) => parseHunks(file.path, file.patch).map((hunk) => hunk.hashInput)),
  );
  return new Map(
    await Promise.all(
      [...inputs].map(async (input) => [input, await hashHunkInput(input)] as const),
    ),
  );
};

export function useHunkHashes(files: ReadonlyArray<ReviewDiffFile>): HunkHashes {
  const [hashes, setHashes] = useState<ReadonlyMap<string, string>>(new Map());
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    hashAll(files).then(
      (next) => {
        if (!active) return;
        setHashes(next);
        setFailed(false);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [files]);

  return { hashOf: (hunk) => hashes.get(hunk.hashInput), failed };
}
