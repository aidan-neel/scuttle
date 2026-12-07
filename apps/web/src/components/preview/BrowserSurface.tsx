import { describeApiError, type ScuttlePlatformApi } from "@scuttle/client-runtime";
import type { PreviewActionInput, PreviewTab } from "@scuttle/contracts";
import { useEffect, useRef, useState } from "react";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { BrowserActivityLog } from "./BrowserActivityLog.tsx";
import { BrowserDriveStrip } from "./BrowserDriveStrip.tsx";
import { BrowserQuickOpen } from "./BrowserQuickOpen.tsx";
import type { BrowserActivity, BrowserDriver } from "./browserActivity.ts";
import { PreviewStage } from "./PreviewStage.tsx";
import { type PreviewCommand, PreviewToolbar } from "./PreviewToolbar.tsx";
import { previewErrorCount } from "./previewModel.ts";

export interface BrowserControl {
  readonly driver: BrowserDriver;
  readonly activity: ReadonlyArray<BrowserActivity>;
  readonly takeOver: () => void;
  readonly handBack: () => void;
  readonly recordAction: (action: PreviewActionInput) => void;
  readonly showConsole: () => void;
}

interface BrowserSurfaceProps {
  readonly threadId: string;
  readonly tab: PreviewTab | null;
  readonly control: BrowserControl;
  readonly onClose: () => void;
}

export function BrowserSurface({ threadId, tab, control, onClose }: BrowserSurfaceProps) {
  if (tab === null) {
    return (
      <div className="flex min-h-0 flex-1 overflow-y-auto px-6 py-10">
        <div className="m-auto flex w-full max-w-80 flex-col gap-3">
          <h2 className="text-title font-medium text-fg">Open a page</h2>
          <BrowserQuickOpen threadId={threadId} autoFocus onCancel={onClose} />
        </div>
      </div>
    );
  }
  return <ActivePreview tab={tab} control={control} />;
}

function ActivePreview({
  tab,
  control,
}: {
  readonly tab: PreviewTab;
  readonly control: BrowserControl;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  const [api, setApi] = useState<ScuttlePlatformApi | null>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    getPlatformApi().then(
      (resolved) => {
        if (active) setApi(resolved);
      },
      (cause) => {
        if (active) setNotice(describeApiError(cause, "The preview server is unreachable."));
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const command: PreviewCommand = (fallback, run) => {
    void (async () => {
      try {
        await run(await getPlatformApi());
        setNotice(null);
      } catch (cause) {
        setNotice(describeApiError(cause, fallback));
      }
    })();
  };
  const reload = () =>
    command("Couldn't reload the page.", (client) =>
      client.navigatePreviewTab(tab.id, { url: tab.url }),
    );

  const takeOver = () => {
    control.takeOver();
    surfaceRef.current?.focus({ preventScroll: true });
  };

  return (
    <div className="@container/browser flex min-h-0 flex-1 flex-col">
      <PreviewToolbar
        tab={tab}
        onReload={reload}
        onInvalidAddress={() =>
          setNotice("Enter a port like 5173 or a URL like https://example.com.")
        }
        command={command}
        onShowConsole={control.showConsole}
      />
      <PreviewStage
        key={tab.id}
        tab={tab}
        screenshotUrl={api === null ? null : api.previewScreenshotUrl(tab.id, tab.revision)}
        notice={notice}
        surfaceRef={surfaceRef}
        onNotice={setNotice}
        onReload={reload}
        onAction={control.recordAction}
      />
      <BrowserDriveStrip
        driver={control.driver}
        latest={control.activity.at(-1)}
        errorCount={previewErrorCount(tab)}
        onTakeOver={takeOver}
        onHandBack={control.handBack}
        onShowConsole={control.showConsole}
      />
      <BrowserActivityLog entries={control.activity} />
    </div>
  );
}
