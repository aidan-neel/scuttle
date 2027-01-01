import { describeApiError } from "@scuttle/client-runtime";
import type {
  ApplyModelStackPresetInput,
  ModelTierConfig,
  ModelTierScope,
} from "@scuttle/contracts";
import { Servers as ServersIcon } from "@mynaui/icons-react";
import { useState } from "react";
import { Skeleton } from "skullet/react";
import { LoadFailure } from "@/components/reviews/ReviewStates.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { SettingsEmpty, SettingsGroup } from "../primitives.tsx";
import { AdvancedStack } from "./AdvancedStack.tsx";
import { useModelStack, useModelStackStore } from "./modelStackStore.ts";
import { PresetsGroup } from "./PresetsGroup.tsx";

const SAVE_FAILED = "Could not save the model stack.";

export function ModelStackSection() {
  const store = useModelStackStore();
  const state = useModelStack();
  const providers = useWorkspaceSelector((s) => s.providers);
  const [pending, setPending] = useState<ApplyModelStackPresetInput["kind"] | null>(null);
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

  const { tiers, presets } = state;

  const changePreset = (input: ApplyModelStackPresetInput) => {
    setError(null);
    setPending(input.kind);
    void store
      .changePreset(input)
      .catch((failure: unknown) => setError(describeApiError(failure, SAVE_FAILED)))
      .finally(() => setPending(null));
  };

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
          className="sticky top-2 z-10 rounded-card bg-raised px-4 py-2.5 text-label text-danger"
        >
          {error}
        </p>
      )}
      {presets.presets.length === 0 ? (
        <SettingsGroup title="Preset">
          <SettingsEmpty icon={ServersIcon} title="No provider connected" />
        </SettingsGroup>
      ) : (
        <PresetsGroup
          presets={presets}
          current={tiers.enabled ? tiers.global : {}}
          providers={providers}
          busy={pending !== null}
          onChange={changePreset}
        />
      )}
      {tiers.enabled && <AdvancedStack tiers={tiers} providers={providers} onSave={save} />}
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
