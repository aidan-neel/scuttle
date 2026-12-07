import { describeApiError } from "@scuttle/client-runtime";
import type { EnvironmentId, LinkedEnvironment } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getCloudApi } from "@/components/settings/cloudClient.ts";

export type LinkedEnvironments =
  | { readonly kind: "loading" }
  | { readonly kind: "signed-out" }
  | { readonly kind: "ready"; readonly environments: ReadonlyArray<LinkedEnvironment> }
  | { readonly kind: "error"; readonly message: string };

const REFRESH_MS = 30_000;
const LOADING: LinkedEnvironments = { kind: "loading" };

const loadLinkedEnvironments = async (): Promise<LinkedEnvironments> => {
  const cloud = await getCloudApi();
  const status = await cloud.getStatus();
  if (status.account.kind === "signed-out") return { kind: "signed-out" };
  const { environments } = await cloud.listEnvironments();

  return { kind: "ready", environments };
};

/** Lists the machines linked to the Scuttle Connect account each time `active` turns on and every 30 seconds while it stays on. */
export function useLinkedEnvironments(
  active: boolean,
): readonly [LinkedEnvironments, retry: () => void] {
  const [state, setState] = useState<LinkedEnvironments>(LOADING);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!active) return;
    let current = true;
    const load = () =>
      loadLinkedEnvironments().then(
        (next) => current && setState(next),
        (error: unknown) =>
          current &&
          setState({
            kind: "error",
            message: describeApiError(error, "Couldn’t load linked machines."),
          }),
      );
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);

    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [active, attempt]);

  const retry = () => {
    setState(LOADING);
    setAttempt((count) => count + 1);
  };

  return [state, retry];
}

export const linkedList = (state: LinkedEnvironments): ReadonlyArray<LinkedEnvironment> =>
  state.kind === "ready" ? state.environments : [];

export const findLinked = (
  state: LinkedEnvironments,
  id: EnvironmentId | null,
): LinkedEnvironment | undefined =>
  id === null ? undefined : linkedList(state).find((environment) => environment.id === id);

/** Signing in comes first; once signed in, machines are linked from the Environments page. */
export const linkSettingsSection = (state: LinkedEnvironments) =>
  state.kind === "signed-out" ? "cloud" : "environments";
