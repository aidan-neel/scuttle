import { describeApiError, type ScuttlePlatformApi } from "@scuttle/client-runtime";
import type { PreviewTab } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { BrowserQuickOpen } from "./BrowserQuickOpen.tsx";
import { PreviewDiagnosticsDrawer } from "./PreviewDiagnosticsDrawer.tsx";
import { PreviewStage } from "./PreviewStage.tsx";
import { type PreviewCommand, PreviewToolbar } from "./PreviewToolbar.tsx";

interface BrowserSurfaceProps {
  readonly threadId: string;
  readonly tab: PreviewTab | null;
  readonly onClose: () => void;
}

export function BrowserSurface({ threadId, tab, onClose }: BrowserSurfaceProps) {
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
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
  return (
    <ActivePreview
      tab={tab}
      diagnosticsOpen={diagnosticsOpen}
      onDiagnosticsOpenChange={setDiagnosticsOpen}
    />
  );
}

interface ActivePreviewProps {
  readonly tab: PreviewTab;
  readonly diagnosticsOpen: boolean;
  readonly onDiagnosticsOpenChange: (open: boolean) => void;
}

function ActivePreview({ tab, diagnosticsOpen, onDiagnosticsOpenChange }: ActivePreviewProps) {
  const [notice, setNotice] = useState<string | null>(null);
  const [api, setApi] = useState<ScuttlePlatformApi | null>(null);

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

  return (
    <>
      <PreviewToolbar
        tab={tab}
        onReload={reload}
        onInvalidAddress={() =>
          setNotice("Enter a port like 5173 or a URL like https://example.com.")
        }
        command={command}
        diagnosticsOpen={diagnosticsOpen}
        onToggleDiagnostics={() => onDiagnosticsOpenChange(!diagnosticsOpen)}
      />
      <PreviewStage
        key={tab.id}
        tab={tab}
        screenshotUrl={api === null ? null : api.previewScreenshotUrl(tab.id, tab.revision)}
        notice={notice}
        onNotice={setNotice}
        onReload={reload}
      />
      {diagnosticsOpen && (
        <PreviewDiagnosticsDrawer tab={tab} onCollapse={() => onDiagnosticsOpenChange(false)} />
      )}
    </>
  );
}
