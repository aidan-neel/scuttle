import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { InlineShow } from "./InlineMotion.tsx";

export type IntroduceAction =
  | { readonly kind: "hidden" }
  | { readonly kind: "ready"; readonly busy: boolean; readonly onIntroduce: () => void };

interface AgentIntroActionsProps {
  readonly onViewAgent: (opener: HTMLElement) => void;
  readonly introduce: IntroduceAction;
}

export function AgentIntroActions({ onViewAgent, introduce }: AgentIntroActionsProps) {
  return (
    <div className="mt-2 flex items-center justify-center text-label">
      <button
        type="button"
        tabIndex={0}
        onClick={(event) => onViewAgent(event.currentTarget)}
        className="cursor-pointer rounded-sm font-medium text-input outline-none transition-colors hover:underline focus-visible:shadow-focus"
      >
        View Scuttlehead
      </button>
      <InlineShow when={introduce.kind === "ready"}>
        {introduce.kind === "ready" && (
          <span className="pl-4">
            <button
              type="button"
              tabIndex={0}
              disabled={introduce.busy}
              onClick={introduce.onIntroduce}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm text-fg-muted outline-none transition-colors hover:text-fg focus-visible:shadow-focus disabled:opacity-50"
            >
              {introduce.busy && <DotSpinner variant="working" label="Starting introduction" />}
              Introduce
            </button>
          </span>
        )}
      </InlineShow>
    </div>
  );
}
