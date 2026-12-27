import type { ForgeStatus } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getGitApi } from "./gitApi.ts";

let lastKnown: ForgeStatus | null = null;

/** `checked` turns true once the sign-in is known, or could not be read. */
export function useGithubForge() {
  const [github, setGithubState] = useState(lastKnown);
  const [checked, setChecked] = useState(lastKnown !== null);
  const setGithub = (status: ForgeStatus | null) => {
    lastKnown = status;
    setGithubState(status);
  };

  useEffect(() => {
    let active = true;
    void getGitApi()
      .then((api) => api.listForges(false))
      .then((forges) => {
        if (active) setGithub(forges.find((forge) => forge.forge === "github") ?? null);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  return { github, checked, setGithub };
}
