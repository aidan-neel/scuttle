import { describeApiError } from "@scuttle/client-runtime";
import type { ModelTierConfig, ModelTierScope } from "@scuttle/contracts";
import { Servers as ServersIcon } from "@mynaui/icons-react";
import { useState } from "react";
import { Skeleton } from "skullet/react";
import { LoadFailure } from "@/components/reviews/ReviewStates.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { SettingsEmpty, SettingsGroup } from "../primitives.tsx";
import { StackMatrix } from "./StackMatrix.tsx";
import { useModelStack, useModelStackStore } from "./modelStackStore.ts";

const SAVE_FAILED = "Could not save the model stack.";

export function ModelStackSection() {
  const store = useModelStackStore();
  const state = useModelStack();
  const providers = useWorkspaceSelector((s) => s.providers);
  const [error, setError] = useState<string | null>(null);

  if (state.kind === "loading") return <StackSkeleton />;
  if (state.kind === "error") {
    return (
      <LoadFailure
        title="Could not load the model stack"
        message={state.message}
        onRetry={state.retry}
      />
    );
  }

  const { tiers } = state;

  const save = async (scope: ModelTierScope, config: ModelTierConfig) => {
    setError(null);
    try {
      await store.updateTiers(scope, config);
    } catch (failure) {
      setError(describeApiError(failure, SAVE_FAILED));
    }
  };

  return (
    <>
      {error !== null && (
        <p
          role="alert"
          className="sticky top-2 z-10 rounded-card bg-raised shadow-raised px-4 py-2.5 text-label text-danger"
        >
          {error}
        </p>
      )}
      {tiers.enabled ? (
        <StackMatrix tiers={tiers} providers={providers} onSave={save} />
      ) : (
        <SettingsGroup>
          <SettingsEmpty icon={ServersIcon} title="Model stack is off" />
        </SettingsGroup>
      )}
    </>
  );
}

function StackSkeleton() {
  return (
    <Skeleton loading label="Loading model stack">
      <div className="flex flex-col gap-2.5">
        <div skullet-block="" className="h-3.5 w-28 rounded-full" />
        <div skullet-block="" className="h-96 rounded-card" />
      </div>
    </Skeleton>
  );
}
