import type { ForgeStatus } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getGitApi } from "./gitApi.ts";

export function useGithubForge() {
  const [github, setGithub] = useState<ForgeStatus | null>(null);

  useEffect(() => {
    let active = true;
    void getGitApi()
      .then((api) => api.listForges(false))
      .then((forges) => {
        if (active) setGithub(forges.find((forge) => forge.forge === "github") ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  return { github, setGithub };
}
