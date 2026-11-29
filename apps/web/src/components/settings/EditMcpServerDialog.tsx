import { Dialog } from "@base-ui/react/dialog";
import { describeApiError } from "@scuttle/client-runtime";
import type { ExternalMcpServer, ExternalMcpTransport } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogFooter,
  DialogSettingRow,
  DialogSettings,
  DialogShell,
} from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  buildMcpCreateInput,
  buildMcpUpdateInput,
  draftFromMcpServer,
  emptyMcpDraft,
  type McpServerDraft,
  parseMcpServersJson,
} from "./mcpServersModel.ts";

const FIELD =
  "h-8 rounded-control bg-chrome px-2.5 text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus";
const TEXTAREA =
  "w-full resize-y rounded-control bg-chrome p-2.5 font-mono text-meta leading-5 text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus";
const BLOCK =
  "relative flex flex-col gap-1.5 py-3 pr-1.5 before:absolute before:top-0 before:right-1.5 before:left-0 before:h-px before:bg-dialog-line";

const GLOBAL_SCOPE = "__global__";

const TRANSPORT_OPTIONS: ReadonlyArray<{
  readonly value: ExternalMcpTransport;
  readonly label: string;
}> = [
  { value: "stdio", label: "Stdio command" },
  { value: "http", label: "HTTP / SSE" },
];

type Mode = "form" | "json";

function McpForm({
  server,
  onOpenChange,
  onSaved,
}: {
  readonly server: ExternalMcpServer | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved: () => void;
}) {
  const projects = useWorkspaceSelector((s) => s.projects);
  const editing = server !== null;
  const [mode, setMode] = useState<Mode>("form");
  const [draft, setDraft] = useState<McpServerDraft>(() =>
    server === null ? emptyMcpDraft() : draftFromMcpServer(server),
  );
  const [jsonText, setJsonText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const patch = (next: Partial<McpServerDraft>) => {
    setDraft((prev) => ({ ...prev, ...next }));
    setError(null);
  };

  const scopeOptions: ReadonlyArray<PickerOption<string>> = [
    { value: GLOBAL_SCOPE, label: "All projects (Global)" },
    ...projects.map((p) => ({ value: p.id, label: p.name })),
  ];

  const submit = async () => {
    if (saving) return;
    setError(null);
    setSaving(true);
    try {
      const api = await getPlatformApi();
      if (!editing && mode === "json") {
        const parsed = parseMcpServersJson(jsonText, draft.projectId);
        if (!parsed.ok) {
          setError(parsed.message);
          setSaving(false);
          return;
        }
        for (const item of parsed.value) {
          await api.createMcpServer(item);
        }
      } else if (editing) {
        const built = buildMcpUpdateInput(draft);
        if (!built.ok) {
          setError(built.message);
          setSaving(false);
          return;
        }
        await api.updateMcpServer(server.id, built.value);
      } else {
        const built = buildMcpCreateInput(draft);
        if (!built.ok) {
          setError(built.message);
          setSaving(false);
          return;
        }
        await api.createMcpServer(built.value);
      }
      onSaved();
      onOpenChange(false);
    } catch (cause) {
      setError(describeApiError(cause, "Could not save MCP server."));
      setSaving(false);
    }
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="px-5 pt-5 pb-3">
        <Dialog.Title className="font-display text-title font-medium tracking-[-0.01em] text-fg">
          {editing ? `Edit ${server.name}` : "Add MCP server"}
        </Dialog.Title>
        {!editing && (
          <div
            role="radiogroup"
            aria-label="Input mode"
            className="mt-3 inline-flex h-7 items-center gap-0.5 rounded-control bg-fg/6 p-0.5"
          >
            {(
              [
                ["form", "Form"],
                ["json", "Paste JSON"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={mode === value}
                onClick={() => {
                  setMode(value);
                  setError(null);
                }}
                className={cn(
                  "h-6 cursor-pointer rounded-chip px-2.5 text-label outline-none transition-[background-color,color,box-shadow] duration-(--dur-hover)",
                  mode === value
                    ? "bg-raised text-fg shadow-raised"
                    : "text-fg-muted hover:text-fg",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <DialogSettings>
          <DialogSettingRow label="Scope">
            <Picker
              label="Scope"
              value={draft.projectId ?? GLOBAL_SCOPE}
              options={scopeOptions}
              onValueChange={(value) =>
                patch({ projectId: value === GLOBAL_SCOPE ? null : (value as ProjectId) })
              }
              variant="field"
            />
          </DialogSettingRow>

          {!editing && mode === "json" ? (
            <div className={BLOCK}>
              <span className="text-label text-fg-muted">mcpServers JSON</span>
              <textarea
                rows={9}
                spellCheck={false}
                value={jsonText}
                onChange={(event) => {
                  setJsonText(event.target.value);
                  setError(null);
                }}
                aria-label="MCP servers JSON"
                placeholder={`{\n  "mcpServers": {\n    "linear": {\n      "url": "https://mcp.linear.app/mcp"\n    }\n  }\n}`}
                className={TEXTAREA}
              />
            </div>
          ) : (
            <>
              <DialogSettingRow label="Name">
                <input
                  ref={nameRef}
                  type="text"
                  value={draft.name}
                  onChange={(event) => patch({ name: event.target.value })}
                  placeholder="linear"
                  aria-label="Name"
                  autoComplete="off"
                  spellCheck={false}
                  className={cn(FIELD, "w-60 font-mono")}
                />
              </DialogSettingRow>
              <DialogSettingRow label="Transport">
                <div
                  role="radiogroup"
                  aria-label="Transport"
                  className="inline-flex h-7 items-center gap-0.5 rounded-control bg-fg/6 p-0.5"
                >
                  {TRANSPORT_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={draft.transport === option.value}
                      onClick={() => patch({ transport: option.value })}
                      className={cn(
                        "h-6 cursor-pointer rounded-chip px-2.5 text-label outline-none transition-[background-color,color,box-shadow] duration-(--dur-hover)",
                        draft.transport === option.value
                          ? "bg-raised text-fg shadow-raised"
                          : "text-fg-muted hover:text-fg",
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </DialogSettingRow>

              {draft.transport === "stdio" ? (
                <>
                  <DialogSettingRow label="Command">
                    <input
                      type="text"
                      value={draft.command}
                      onChange={(event) => patch({ command: event.target.value })}
                      placeholder="npx"
                      aria-label="Command"
                      autoComplete="off"
                      spellCheck={false}
                      className={cn(FIELD, "w-60 font-mono")}
                    />
                  </DialogSettingRow>
                  <DialogSettingRow label="Arguments">
                    <input
                      type="text"
                      value={draft.argsText}
                      onChange={(event) => patch({ argsText: event.target.value })}
                      placeholder="-y @modelcontextprotocol/server-github"
                      aria-label="Arguments"
                      autoComplete="off"
                      spellCheck={false}
                      className={cn(FIELD, "w-60 font-mono")}
                    />
                  </DialogSettingRow>
                  <div className={BLOCK}>
                    <span className="text-label text-fg-muted">
                      Environment variables (KEY=value per line)
                    </span>
                    <textarea
                      rows={3}
                      spellCheck={false}
                      value={draft.envText}
                      onChange={(event) => patch({ envText: event.target.value })}
                      aria-label="Environment variables"
                      placeholder="GITHUB_PERSONAL_ACCESS_TOKEN=ghp_..."
                      className={TEXTAREA}
                    />
                  </div>
                </>
              ) : (
                <>
                  <DialogSettingRow label="URL">
                    <input
                      type="url"
                      value={draft.url}
                      onChange={(event) => patch({ url: event.target.value })}
                      placeholder="https://mcp.example.com/mcp"
                      aria-label="URL"
                      autoComplete="off"
                      spellCheck={false}
                      className={cn(FIELD, "w-60 font-mono")}
                    />
                  </DialogSettingRow>
                  <div className={BLOCK}>
                    <span className="text-label text-fg-muted">
                      HTTP headers (Header: value per line)
                    </span>
                    <textarea
                      rows={3}
                      spellCheck={false}
                      value={draft.headersText}
                      onChange={(event) => patch({ headersText: event.target.value })}
                      aria-label="HTTP headers"
                      placeholder="Authorization: Bearer ..."
                      className={TEXTAREA}
                    />
                  </div>
                </>
              )}
            </>
          )}
        </DialogSettings>
      </div>

      <DialogFooter>
        <div className="min-w-0 flex-1">{error !== null && <DialogAlert message={error} />}</div>
        <Button
          type="button"
          variant="ghost"
          size="dialog"
          disabled={saving}
          onClick={() => onOpenChange(false)}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="dialog"
          disabled={saving}
          className="font-medium"
        >
          {saving && <DotSpinner variant="working" label="Saving" />}
          {editing ? "Save changes" : mode === "json" ? "Import servers" : "Add server"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function EditMcpServerDialog({
  open,
  server,
  onOpenChange,
  onSaved,
}: {
  readonly open: boolean;
  readonly server: ExternalMcpServer | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved: () => void;
}) {
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      className="top-[8vh] max-h-[84vh] w-[min(34rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <McpForm
        key={server?.id ?? "new"}
        server={server}
        onOpenChange={onOpenChange}
        onSaved={onSaved}
      />
    </DialogShell>
  );
}
