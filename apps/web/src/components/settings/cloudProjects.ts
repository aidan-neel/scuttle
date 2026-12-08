import { describeApiError, type ScuttleCloudApi } from "@scuttle/client-runtime";
import type { CloudProjectEntry, CloudProjectsView } from "@scuttle/contracts";
import { useEffect, useRef, useState } from "react";
import { getCloudApi } from "./cloudClient.ts";

export type CloudProjectsLoad =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly view: CloudProjectsView }
  | { readonly kind: "failed"; readonly message: string };

export const availableEntries = (load: CloudProjectsLoad) =>
  load.kind === "ready" && load.view.kind === "ready"
    ? load.view.entries.filter(
        (entry): entry is Extract<CloudProjectEntry, { status: "available" }> =>
          entry.status === "available",
      )
    : [];

export const repoLabel = (entry: CloudProjectEntry) =>
  entry.project.githubRepo ?? entry.project.repoUrl;

/** Loads the synced project catalog while `active`, keeping the newest answer when calls overlap. */
export function useCloudProjects(active: boolean) {
  const [load, setLoad] = useState<CloudProjectsLoad>({ kind: "idle" });
  const latest = useRef(0);

  const run = async (call: (api: ScuttleCloudApi) => Promise<CloudProjectsView>) => {
    const request = ++latest.current;
    setLoad((current) => (current.kind === "ready" ? current : { kind: "loading" }));
    try {
      const view = await call(await getCloudApi());
      if (request === latest.current) setLoad({ kind: "ready", view });
    } catch (error) {
      if (request !== latest.current) return;
      setLoad({
        kind: "failed",
        message: describeApiError(error, "Couldn’t load cloud projects."),
      });
    }
  };

  const refresh = () => run((api) => api.listCloudProjects());

  useEffect(() => {
    if (active) void refresh();
  }, [active]);

  return { load, refresh, syncNow: () => run((api) => api.syncCloudProjects()) };
}
