import { createScuttleSkillSourcesApi, describeApiError } from "@scuttle/client-runtime";
import type { SkillSourcesState } from "@scuttle/contracts";
import { useEffect, useState } from "react";

export type SkillSourcesView =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly sources: SkillSourcesState }
  | { readonly kind: "error"; readonly message: string };

const api = createScuttleSkillSourcesApi();

export const withExtraDir = (dirs: ReadonlyArray<string>, dir: string): ReadonlyArray<string> => {
  const trimmed = dir.trim();
  return trimmed.length === 0 || dirs.includes(trimmed) ? dirs : [...dirs, trimmed];
};

export function useSkillSources() {
  const [view, setView] = useState<SkillSourcesView>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api.getSources().then(
      (sources) => live && setView({ kind: "ready", sources }),
      (cause: unknown) =>
        live &&
        setView({
          kind: "error",
          message: describeApiError(cause, "Could not load skill folders."),
        }),
    );
    return () => {
      live = false;
    };
  }, []);

  const run = async (action: () => Promise<SkillSourcesState>, fallback: string) => {
    setBusy(true);
    setActionError(null);
    try {
      setView({ kind: "ready", sources: await action() });
      return true;
    } catch (cause) {
      setActionError(describeApiError(cause, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const extraDirs = view.kind === "ready" ? view.sources.extraDirs : [];

  return {
    view,
    busy,
    actionError,
    addDir: (dir: string) =>
      run(
        () => api.updateSources({ extraDirs: [...withExtraDir(extraDirs, dir)] }),
        "Could not add the folder.",
      ),
    removeDir: (dir: string) =>
      run(
        () => api.updateSources({ extraDirs: extraDirs.filter((entry) => entry !== dir) }),
        "Could not remove the folder.",
      ),
    rescan: () => run(() => api.rescan(), "Could not rescan skills."),
  };
}
