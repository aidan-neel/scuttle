import type { ForgeKind } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getGitApi } from "@/components/git/gitApi.ts";
import { LOCAL } from "@/lib/workspaceScope.ts";
import { LOCAL_TARGET, type TargetKey } from "./EnvironmentTargetList.tsx";

const NONE: ReadonlyArray<ForgeKind> = [];

/** Which of `watched` the destination isn't signed in to. Empty until it answers. */
export function useSignedOutForges(
  target: TargetKey | null,
  watched: ReadonlyArray<ForgeKind>,
): ReadonlyArray<ForgeKind> {
  const [result, setResult] = useState<{ key: string; forges: ReadonlyArray<ForgeKind> } | null>(
    null,
  );
  const key = target !== null && watched.length > 0 ? `${target}:${watched.join()}` : null;

  useEffect(() => {
    if (key === null || target === null) return;
    let active = true;
    void getGitApi(target === LOCAL_TARGET ? LOCAL : { kind: "remote", environmentId: target })
      .then((api) => api.listForges(false))
      .then(
        (statuses) => {
          const isSignedIn = (kind: ForgeKind) =>
            statuses.some(({ forge, connected }) => forge === kind && connected);
          if (active) setResult({ key, forges: watched.filter((kind) => !isSignedIn(kind)) });
        },
        // Without an answer there is nothing certain to say.
        () => undefined,
      );

    return () => {
      active = false;
    };
  }, [key]);

  return result?.key === key ? result.forges : NONE;
}
