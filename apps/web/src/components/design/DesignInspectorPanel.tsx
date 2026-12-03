import { omitUndefined } from "@scuttle/shared/object";
import { Tabs } from "@base-ui/react/tabs";
import { X as XIcon } from "@mynaui/icons-react";
import type { DesignArtboard, DesignFile, UpdateDesignArtboardInput } from "@scuttle/contracts";
import type { DesignArtboardId } from "@scuttle/shared/ids";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils.ts";
import { ExportPanel, JsxPanel, TAB } from "./DesignArtboardPanels.tsx";
import { parseDimension } from "./designCanvasModel.ts";

interface DesignInspectorPanelProps {
  readonly file: DesignFile | null;
  readonly artboard: DesignArtboard | null;
  readonly onArtboardChange: (artboard: DesignArtboard) => void;
  readonly onDeleteArtboard: (artboardId: DesignArtboardId) => Promise<void>;
  readonly onClose: () => void;
}

const FIELD =
  "h-7 w-full min-w-0 rounded-control bg-canvas px-2 text-label text-fg shadow-[inset_0_0_0_1px_var(--color-edge)] outline-none placeholder:text-fg-faint focus:shadow-[inset_0_0_0_1px_var(--color-edge-strong),var(--shadow-focus)] aria-invalid:shadow-[inset_0_0_0_1px_var(--color-danger)]";
const CODE =
  "w-full resize-y rounded-row bg-canvas p-2.5 font-mono text-[0.75rem] leading-[1.15rem] text-fg-secondary shadow-[inset_0_0_0_1px_var(--color-edge)] outline-none focus:shadow-[inset_0_0_0_1px_var(--color-edge-strong),var(--shadow-focus)]";

const INSPECTOR_TABS = [
  { id: "code", label: "HTML/CSS" },
  { id: "jsx", label: "JSX" },
  { id: "export", label: "Export" },
] as const;

export function DesignInspectorPanel({
  file,
  artboard,
  onArtboardChange,
  onDeleteArtboard,
  onClose,
}: DesignInspectorPanelProps) {
  return (
    <aside
      aria-label="Artboard inspector"
      className="flex w-75 max-w-[calc(100vw-2rem)] shrink-0 flex-col border-l border-line bg-sidebar shadow-[-12px_0_32px_-16px_rgb(0_0_0/45%)]"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
        <h2 className="min-w-0 flex-1 truncate text-label font-medium text-fg">
          {artboard?.name ?? "Inspector"}
        </h2>
        <Button variant="ghost" size="icon-sm" aria-label="Close inspector" onClick={onClose}>
          <Icon icon={XIcon} />
        </Button>
      </header>
      {artboard === null ? (
        <div className="flex flex-col gap-1 px-4 py-5">
          <p className="text-label text-fg-secondary">No artboard selected</p>
          <p className="text-meta leading-5 text-fg-muted">
            {file === null
              ? "Open a design file to inspect its artboards."
              : "Select an artboard on the canvas to edit its size and code, copy JSX, or export a PNG."}
          </p>
        </div>
      ) : (
        <ArtboardInspector
          key={artboard.id}
          artboard={artboard}
          onArtboardChange={onArtboardChange}
          onDeleteArtboard={onDeleteArtboard}
        />
      )}
    </aside>
  );
}

interface ArtboardDraft {
  readonly name?: string;
  readonly width?: string;
  readonly height?: string;
  readonly background?: string;
}

const saveArtboard = async (artboardId: DesignArtboardId, patch: UpdateDesignArtboardInput) =>
  (await getPlatformApi()).updateDesignArtboard(artboardId, patch);

function ArtboardInspector({
  artboard,
  onArtboardChange,
  onDeleteArtboard,
}: {
  readonly artboard: DesignArtboard;
  readonly onArtboardChange: (artboard: DesignArtboard) => void;
  readonly onDeleteArtboard: (artboardId: DesignArtboardId) => Promise<void>;
}) {
  const [draft, setDraft] = useState<ArtboardDraft>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<"code" | "jsx" | "export">("code");

  const parsedWidth = draft.width === undefined ? artboard.width : parseDimension(draft.width);
  const parsedHeight = draft.height === undefined ? artboard.height : parseDimension(draft.height);
  const dirty = Object.keys(draft).length > 0;
  const background = draft.background ?? artboard.background;

  const edit = (patch: ArtboardDraft) => setDraft((current) => ({ ...current, ...patch }));
  const resetDraft = () => setDraft({});

  const apply = async (patch: UpdateDesignArtboardInput) => {
    setSaving(true);
    setError(null);
    try {
      onArtboardChange(await saveArtboard(artboard.id, patch));
      return true;
    } catch {
      setError("Couldn't save the artboard. Try again.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveProperties = async () => {
    if (parsedWidth === null || parsedHeight === null) {
      return setError("Width and height must be whole numbers from 1 to 10000.");
    }
    const trimmedName = draft.name?.trim();
    const saved = await apply({
      ...(trimmedName ? { name: trimmedName } : {}),
      width: parsedWidth,
      height: parsedHeight,
      ...(draft.background !== undefined
        ? { background: draft.background.trim() || "transparent" }
        : {}),
    });
    if (saved) resetDraft();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <form
        className="flex flex-col gap-2.5 border-b border-line px-4 py-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          void saveProperties();
        }}
      >
        <Field label="Name">
          <input
            value={draft.name ?? artboard.name}
            onChange={(e) => edit({ name: e.target.value })}
            maxLength={200}
            className={FIELD}
          />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Width">
            <input
              inputMode="numeric"
              value={draft.width ?? String(artboard.width)}
              aria-invalid={parsedWidth === null}
              onChange={(e) => edit({ width: e.target.value })}
              className={cn(FIELD, "font-mono tabular-nums")}
            />
          </Field>
          <Field label="Height">
            <input
              inputMode="numeric"
              value={draft.height ?? String(artboard.height)}
              aria-invalid={parsedHeight === null}
              onChange={(e) => edit({ height: e.target.value })}
              className={cn(FIELD, "font-mono tabular-nums")}
            />
          </Field>
        </div>
        <Field label="Background">
          <div className="relative">
            <span
              aria-hidden
              className="absolute top-1/2 left-2 size-3.5 -translate-y-1/2 rounded-[3px] shadow-[inset_0_0_0_1px_var(--color-edge)]"
              style={{ background }}
            />
            <input
              value={background}
              onChange={(e) => edit({ background: e.target.value })}
              className={cn(FIELD, "pl-7 font-mono")}
            />
          </div>
        </Field>
        <div className="flex h-7 items-center justify-between">
          <span className="text-label text-fg-muted">Fit content</span>
          <Switch
            aria-label="Fit artboard height to content"
            checked={artboard.fitContent}
            disabled={saving}
            onCheckedChange={(fitContent) => void apply({ fitContent })}
          />
        </div>
        {error !== null && (
          <p role="alert" className="text-meta text-danger">
            {error}
          </p>
        )}
        {dirty && (
          <div className="flex justify-end gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={() => {
                resetDraft();
                setError(null);
              }}
            >
              Reset
            </Button>
            <Button type="submit" variant="primary" size="md" disabled={saving}>
              Save
            </Button>
          </div>
        )}
      </form>

      <Tabs.Root
        value={inspectorTab}
        onValueChange={(value) => {
          if (value === "code" || value === "jsx" || value === "export") setInspectorTab(value);
        }}
        className="flex flex-col gap-3 px-4 py-3.5"
      >
        <Tabs.List className="relative flex gap-0.5 rounded-control bg-panel p-0.5 shadow-[inset_0_0_0_1px_var(--color-edge)]">
          <HorizontalSlidingIndicator
            activeKey={inspectorTab}
            className="rounded-chip bg-selected shadow-[inset_0_0_0_1px_var(--color-edge)]"
          />
          {INSPECTOR_TABS.map((item) => (
            <Tabs.Tab key={item.id} value={item.id} className={TAB}>
              <span className="relative z-10">{item.label}</span>
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value="code" className="outline-none">
          <CodePanel artboard={artboard} onSave={apply} />
        </Tabs.Panel>
        <Tabs.Panel value="jsx" className="outline-none">
          <JsxPanel artboard={artboard} />
        </Tabs.Panel>
        <Tabs.Panel value="export" className="outline-none">
          <ExportPanel artboard={artboard} onDelete={() => onDeleteArtboard(artboard.id)} />
        </Tabs.Panel>
      </Tabs.Root>
    </div>
  );
}

function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-meta text-fg-muted">{label}</span>
      {children}
    </label>
  );
}

function CodePanel({
  artboard,
  onSave,
}: {
  readonly artboard: DesignArtboard;
  readonly onSave: (patch: UpdateDesignArtboardInput) => Promise<boolean>;
}) {
  const [html, setHtml] = useState<string | null>(null);
  const [css, setCss] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = html !== null || css !== null;

  const save = async () => {
    setSaving(true);
    const saved = await onSave(omitUndefined({ html: html ?? undefined, css: css ?? undefined }));
    setSaving(false);
    if (!saved) return;
    setHtml(null);
    setCss(null);
  };

  return (
    <div className="flex flex-col gap-2.5">
      <Field label="HTML">
        <textarea
          spellCheck={false}
          rows={10}
          value={html ?? artboard.html}
          onChange={(e) => setHtml(e.target.value)}
          className={CODE}
        />
      </Field>
      <Field label="CSS">
        <textarea
          spellCheck={false}
          rows={7}
          value={css ?? artboard.css}
          placeholder=".hero { padding: 48px; }"
          onChange={(e) => setCss(e.target.value)}
          className={CODE}
        />
      </Field>
      <div className="flex items-center justify-end gap-1.5">
        {dirty && (
          <Button
            variant="ghost"
            size="md"
            onClick={() => {
              setHtml(null);
              setCss(null);
            }}
          >
            Discard
          </Button>
        )}
        <Button variant="primary" size="md" disabled={!dirty || saving} onClick={() => void save()}>
          Save code
        </Button>
      </div>
    </div>
  );
}
