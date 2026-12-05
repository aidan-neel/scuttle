import { describeApiError } from "@scuttle/client-runtime";
import type { ExternalMcpServer, ExternalMcpTransport } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { type KeyboardEvent, type RefObject, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogFooter,
  DialogSettingRow,
  DialogSettings,
  DialogShell,
  DialogTitle,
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
  mcpNameError,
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

interface SegmentOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

const TRANSPORT_OPTIONS: ReadonlyArray<SegmentOption<ExternalMcpTransport>> = [
  { value: "stdio", label: "Stdio command" },
  { value: "http", label: "HTTP / SSE" },
];

type Mode = "form" | "json";

const MODE_OPTIONS: ReadonlyArray<SegmentOption<Mode>> = [
  { value: "form", label: "Form" },
  { value: "json", label: "Paste JSON" },
];

const ARROW_STEPS: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
};

function SegmentedRadio<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: ReadonlyArray<SegmentOption<T>>;
  readonly onChange: (value: T) => void;
  readonly className?: string;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = ARROW_STEPS[event.key];
    if (step === undefined) return;

    const current = options.findIndex((option) => option.value === value);
    const next = (current + step + options.length) % options.length;
    const target = options[next];
    if (target === undefined) return;

    event.preventDefault();
    onChange(target.value);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        "inline-flex h-7 items-center gap-0.5 rounded-control bg-fg/6 p-0.5",
        className,
      )}
    >
      {options.map((option) => {
        const checked = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={cn(
              "h-6 cursor-pointer rounded-chip px-2.5 text-label outline-none transition-[background-color,color,box-shadow] duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
              checked ? "bg-raised text-fg shadow-raised" : "text-fg-muted hover:text-fg",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

interface TextFieldProps {
  readonly label: string;
  readonly value: string;
  readonly placeholder: string;
  readonly onChange: (value: string) => void;
}

function MonoInputRow({
  label,
  type = "text",
  value,
  placeholder,
  onChange,
  inputRef,
}: TextFieldProps & {
  readonly type?: "text" | "url";
  readonly inputRef?: RefObject<HTMLInputElement | null>;
}) {
  return (
    <DialogSettingRow label={label}>
      <input
        ref={inputRef}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        className={cn(FIELD, "w-60 font-mono")}
      />
    </DialogSettingRow>
  );
}

function TextBlock({
  caption,
  label,
  rows,
  value,
  placeholder,
  onChange,
}: TextFieldProps & { readonly caption: string; readonly rows: number }) {
  return (
    <div className={BLOCK}>
      <span className="text-label text-fg-muted">{caption}</span>
      <textarea
        rows={rows}
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        placeholder={placeholder}
        className={TEXTAREA}
      />
    </div>
  );
}

function McpForm({
  server,
  nameRef,
  onOpenChange,
  onSaved,
}: {
  readonly server: ExternalMcpServer | null;
  readonly nameRef: RefObject<HTMLInputElement | null>;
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

  const patch = (next: Partial<McpServerDraft>) => {
    setDraft((prev) => ({ ...prev, ...next }));
    setError(null);
  };

  const scopeOptions: ReadonlyArray<PickerOption<string>> = [
    { value: GLOBAL_SCOPE, label: "All projects (Global)" },
    ...projects.map((p) => ({ value: p.id, label: p.name })),
  ];

  const fail = (message: string) => {
    setError(message);
    setSaving(false);
  };

  const failDraft = (message: string) => {
    fail(message);
    if (mcpNameError(draft) !== null) nameRef.current?.focus();
  };

  const submit = async () => {
    if (saving) return;
    setError(null);
    setSaving(true);
    try {
      const api = await getPlatformApi();
      if (!editing && mode === "json") {
        const parsed = parseMcpServersJson(jsonText, draft.projectId);
        if (!parsed.ok) return fail(parsed.message);
        for (const item of parsed.value) {
          await api.createMcpServer(item);
        }
      } else if (editing) {
        const built = buildMcpUpdateInput(draft);
        if (!built.ok) return failDraft(built.message);
        await api.updateMcpServer(server.id, built.value);
      } else {
        const built = buildMcpCreateInput(draft);
        if (!built.ok) return failDraft(built.message);
        await api.createMcpServer(built.value);
      }
      onSaved();
      onOpenChange(false);
    } catch (cause) {
      fail(describeApiError(cause, "Could not save MCP server."));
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
        <DialogTitle>{editing ? `Edit ${server.name}` : "Add MCP server"}</DialogTitle>
        {!editing && (
          <SegmentedRadio
            label="Input mode"
            value={mode}
            options={MODE_OPTIONS}
            onChange={(next) => {
              setMode(next);
              setError(null);
            }}
            className="mt-3"
          />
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
            <TextBlock
              caption="mcpServers JSON"
              label="MCP servers JSON"
              rows={9}
              value={jsonText}
              onChange={(value) => {
                setJsonText(value);
                setError(null);
              }}
              placeholder={`{\n  "mcpServers": {\n    "linear": {\n      "url": "https://mcp.linear.app/mcp"\n    }\n  }\n}`}
            />
          ) : (
            <>
              <MonoInputRow
                label="Name"
                inputRef={nameRef}
                value={draft.name}
                onChange={(name) => patch({ name })}
                placeholder="linear"
              />
              <DialogSettingRow label="Transport">
                <SegmentedRadio
                  label="Transport"
                  value={draft.transport}
                  options={TRANSPORT_OPTIONS}
                  onChange={(transport) => patch({ transport })}
                />
              </DialogSettingRow>

              {draft.transport === "stdio" ? (
                <>
                  <MonoInputRow
                    label="Command"
                    value={draft.command}
                    onChange={(command) => patch({ command })}
                    placeholder="npx"
                  />
                  <MonoInputRow
                    label="Arguments"
                    value={draft.argsText}
                    onChange={(argsText) => patch({ argsText })}
                    placeholder="-y @modelcontextprotocol/server-github"
                  />
                  <TextBlock
                    caption="Environment variables (KEY=value per line)"
                    label="Environment variables"
                    rows={3}
                    value={draft.envText}
                    onChange={(envText) => patch({ envText })}
                    placeholder="GITHUB_PERSONAL_ACCESS_TOKEN=ghp_..."
                  />
                </>
              ) : (
                <>
                  <MonoInputRow
                    label="URL"
                    type="url"
                    value={draft.url}
                    onChange={(url) => patch({ url })}
                    placeholder="https://mcp.example.com/mcp"
                  />
                  <TextBlock
                    caption="HTTP headers (Header: value per line)"
                    label="HTTP headers"
                    rows={3}
                    value={draft.headersText}
                    onChange={(headersText) => patch({ headersText })}
                    placeholder="Authorization: Bearer ..."
                  />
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
  const nameRef = useRef<HTMLInputElement>(null);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      initialFocus={nameRef}
      className="top-[8vh] max-h-[84vh] w-[min(34rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <McpForm
        key={server?.id ?? "new"}
        server={server}
        nameRef={nameRef}
        onOpenChange={onOpenChange}
        onSaved={onSaved}
      />
    </DialogShell>
  );
}
