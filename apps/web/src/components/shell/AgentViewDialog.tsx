import { Dialog } from "@base-ui/react/dialog";
import { Globe as GlobeIcon, X as XIcon } from "@mynaui/icons-react";
import type { WorkspaceTarget } from "@scuttle/client-runtime";
import { useState } from "react";
import { displayPreviewAddress } from "@/components/preview/previewModel.ts";
import {
  ImageLightboxControls,
  ImageLightboxStage,
} from "@/components/thread/ImageLightboxStage.tsx";
import { useImageZoom } from "@/components/thread/useImageZoom.ts";
import { useLightboxKeys } from "@/components/thread/useLightboxKeys.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DialogShell } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { useGlance } from "@/lib/useGlance.ts";
import type { AgentView } from "./agentViews.ts";

const LIVE_REFRESH_MS = 1_500;

/** Watches one browser page. When the page closes, its last picture stays until the user leaves. */
export function AgentViewDialog({
  start,
  views,
  target,
  open,
  onOpenChange,
  returnFocus,
}: {
  readonly start: AgentView;
  readonly views: ReadonlyArray<AgentView>;
  readonly target: WorkspaceTarget;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly returnFocus: OpenerReturnFocus;
}) {
  const [visit, setVisit] = useState({ open, count: 0 });
  const [picked, setPicked] = useState(start);
  if (open !== visit.open) {
    setVisit({ open, count: visit.count + (open ? 1 : 0) });
    if (open) setPicked(start);
  }

  const live = views.find((view) => view.tab.id === picked.tab.id);
  if (live !== undefined && live.tab !== picked.tab) setPicked(live);
  const { tab, owner } = live ?? picked;
  const pages = (live === undefined ? [picked, ...views] : views).toSorted((a, b) =>
    a.tab.id.localeCompare(b.tab.id),
  );
  const position = pages.findIndex((page) => page.tab.id === tab.id);
  const step = (delta: number) => {
    const next = pages[(position + delta + pages.length) % pages.length];
    if (next !== undefined) setPicked(next);
  };

  const picture = useGlance(target, open && live !== undefined ? tab.id : null, LIVE_REFRESH_MS);
  const zoom = useImageZoom(`${visit.count}:${tab.id}`);
  useLightboxKeys({ open, multiple: pages.length > 1, step, zoom });
  const address = displayPreviewAddress(tab.url);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      popupRef={returnFocus.popupRef}
      finalFocus={returnFocus.finalFocus}
      className="inset-y-0 my-auto h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)]"
    >
      <div data-agent-view-dialog="" className="flex min-h-0 flex-auto flex-col">
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-dialog-line pr-1.5 pl-4">
          <Icon icon={GlobeIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
          <Dialog.Title className="shrink-0 text-label font-medium text-fg">
            {owner}’s browser
          </Dialog.Title>
          <Dialog.Description className="min-w-0 truncate text-meta text-fg-muted">
            {address}
          </Dialog.Description>
          <span className="flex-1" />
          {live === undefined && (
            <span role="status" className="shrink-0 text-meta text-fg-muted">
              Finished
            </span>
          )}
          <Dialog.Close
            aria-label="Close live view"
            render={<Button type="button" variant="ghost" size="icon" />}
          >
            <Icon icon={XIcon} />
          </Dialog.Close>
        </header>
        <ImageLightboxStage
          zoom={zoom}
          imageId={tab.id}
          src={picture ?? undefined}
          alt={`${owner}’s browser showing ${tab.title || address}`}
        />
        <ImageLightboxControls
          zoom={zoom}
          ready={picture !== null}
          position={position + 1}
          total={pages.length}
          onStep={step}
        />
      </div>
    </DialogShell>
  );
}
