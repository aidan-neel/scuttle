import { createScuttleProviderAuthApi, describeApiError } from "@scuttle/client-runtime";
import type { ProviderAuthInfo } from "@scuttle/contracts";
import { createContext, use, useEffect, useEffectEvent, useRef, useState } from "react";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

export const providerAuthApi = createScuttleProviderAuthApi();

type ProviderAuthList =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly infos: ReadonlyMap<string, ProviderAuthInfo> }
  | { readonly kind: "failed"; readonly message: string };

export interface ProviderAuthScopeValue {
  readonly list: ProviderAuthList;
  readonly reload: () => Promise<void>;
  readonly recheck: (providerId: string) => Promise<void>;
  readonly sync: (providerId: string) => void;
  readonly replace: (info: ProviderAuthInfo) => void;
  readonly openSignIn: (providerId: string) => void;
}

export const ProviderAuthContext = createContext<ProviderAuthScopeValue | null>(null);

export const useProviderAuth = (): ProviderAuthScopeValue | null => use(ProviderAuthContext);

export const useProviderAuthInfo = (providerId: string): ProviderAuthInfo | null => {
  const list = useProviderAuth()?.list;

  return list?.kind === "ready" ? (list.infos.get(providerId) ?? null) : null;
};

export function useProviderAuthList() {
  const providers = useWorkspaceSelector((s) => s.providers);
  const { updateProvider } = useWorkspaceActions();
  const [list, setList] = useState<ProviderAuthList>({ kind: "loading" });
  const latest = useRef(0);

  const reload = async () => {
    latest.current += 1;
    const request = latest.current;
    try {
      const infos = await providerAuthApi.list();
      if (request !== latest.current) return;
      setList({ kind: "ready", infos: new Map(infos.map((info) => [info.providerId, info])) });
    } catch (cause) {
      if (request !== latest.current) return;
      const message = describeApiError(cause, "Couldn't load sign-in status.");
      setList((current) => (current.kind === "ready" ? current : { kind: "failed", message }));
    }
  };

  const replace = (info: ProviderAuthInfo) => {
    latest.current += 1;
    setList((current) => {
      const infos = new Map(current.kind === "ready" ? current.infos : []);
      infos.set(info.providerId, info);
      return { kind: "ready", infos };
    });
  };

  const recheck = async (providerId: string) => {
    await updateProvider(providerId, {});
    await reload();
  };

  const sync = (providerId: string) => {
    void Promise.allSettled([updateProvider(providerId, {}), reload()]);
  };

  const onProvidersChanged = useEffectEvent(() => void reload());

  useEffect(() => {
    onProvidersChanged();
  }, [providers]);

  return { list, reload, recheck, sync, replace };
}
