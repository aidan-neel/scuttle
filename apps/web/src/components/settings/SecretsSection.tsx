import { Lock, Plus } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import {
  normalizeVaultName,
  VAULT_NAME_PATTERN,
  type SavedSecretSummary,
} from "@scuttle/contracts";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { SECRET_FIELD, SecretInput } from "@/components/ui/SecretInput.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { useSecretVault } from "@/lib/secretVault.ts";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";

type Editor = { kind: "add" } | { kind: "rotate" | "delete"; entry: SavedSecretSummary };

function VaultEditor({
  editor,
  entries,
  onClose,
  onSaved,
}: {
  readonly editor: Editor;
  readonly entries: ReadonlyArray<SavedSecretSummary>;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const target = useWorkspaceTarget();
  const entry = editor.kind === "add" ? null : editor.entry;
  const [name, setName] = useState(entry?.name ?? "");
  const [label, setLabel] = useState(entry?.label ?? "");
  const [filled, setFilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const duplicate = !entry && entries.some((item) => item.name === normalizeVaultName(name));
  const invalid = !VAULT_NAME_PATTERN.test(name);
  const deleting = editor.kind === "delete";
  const disabled = busy || (!deleting && (!filled || duplicate || invalid));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (disabled) return;
    setBusy(true);
    setError(null);
    const secret = input.current?.value ?? "";
    if (input.current) input.current.value = "";
    setFilled(false);

    try {
      const api = await getPlatformApi(target);
      if (editor.kind === "delete") {
        await api.deleteSavedSecret(editor.entry.id);
      } else {
        await api.saveSecret({ name, label: label.trim() || normalizeVaultName(name), secret });
      }
      onSaved();
    } catch (cause) {
      setError(describeApiError(cause, "Could not update the vault. Try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 px-4 py-4 text-label text-fg-secondary">
      {deleting ? (
        <p className="break-all">
          Delete {entry?.name} from this vault? This won’t revoke the credential at its provider.
        </p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1.5">
              Key name
              <input
                aria-label="Key name"
                className={SECRET_FIELD}
                value={name}
                readOnly={!!entry}
                disabled={busy}
                autoComplete="off"
                maxLength={120}
                placeholder="GITHUB_TOKEN"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="grid min-w-0 gap-1.5">
              Label (optional)
              <input
                aria-label="Label"
                className={SECRET_FIELD}
                value={label}
                disabled={busy}
                autoComplete="off"
                maxLength={120}
                placeholder="GitHub token"
                onChange={(event) => setLabel(event.target.value)}
              />
            </label>
          </div>
          {duplicate && (
            <p role="alert" className="text-danger">
              This key already exists. Use Rotate to replace its value.
            </p>
          )}
          {name && invalid && (
            <p role="alert" className="text-danger">
              Use letters, numbers or underscores, with optional dots or hyphens after the first
              character.
            </p>
          )}
          <div className="grid gap-1.5">
            <label htmlFor="vault-value">{entry ? "New secret value" : "Secret value"}</label>
            <SecretInput
              key={busy ? "saving" : "editing"}
              id="vault-value"
              ref={input}
              disabled={busy}
              placeholder="Paste the value"
              onChange={(event) => setFilled(event.target.value.length > 0)}
            />
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant={deleting ? "destructive" : "primary"} disabled={disabled}>
          {deleting ? "Delete secret" : "Save secret"}
        </Button>
      </div>
    </form>
  );
}

const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

export function SecretsSection() {
  const vault = useSecretVault();
  const [editor, setEditor] = useState<Editor | null>(null);
  const close = () => setEditor(null);
  const form = editor && vault.entries && (
    <VaultEditor
      editor={editor}
      entries={vault.entries}
      onClose={close}
      onSaved={() => {
        close();
        vault.refresh();
      }}
    />
  );

  return (
    <SettingsGroup
      title="Secret Vault"
      action={
        <Button
          variant="ghost"
          size="sm"
          disabled={!vault.entries || !!editor}
          onClick={() => setEditor({ kind: "add" })}
        >
          <Icon icon={Plus} />
          Add secret
        </Button>
      }
    >
      <SettingsRow
        title="Encrypted at rest"
        description="The key is stored separately on this server. Anyone with access to both files can decrypt your secrets."
        control={
          <span className="inline-flex items-center gap-1 rounded-chip bg-primary/12 px-2 py-1 text-meta text-input">
            <Icon icon={Lock} className="size-3" />
            AES-256-GCM
          </span>
        }
      />
      {vault.error ? (
        <SettingsRow title={vault.error} control={<Button onClick={vault.refresh}>Retry</Button>} />
      ) : (
        !vault.entries && <SettingsRow title="Loading secrets…" />
      )}
      {editor?.kind === "add" && form}
      {!editor && vault.entries?.length === 0 && (
        <SettingsRow
          title="No saved secrets"
          description="Add one here or save a value when an agent asks for it."
        />
      )}
      {vault.entries?.map((entry) => (
        <div key={entry.id}>
          <SettingsRow
            title={<span className="break-all">{entry.label}</span>}
            description={
              <div className="space-y-1">
                <p className="font-mono break-all">
                  {entry.name} · {entry.masked}
                </p>
                <p>
                  Updated {date(entry.updatedAt)} ·{" "}
                  {entry.lastUsedAt ? "Last used " + date(entry.lastUsedAt) : "Never used"}
                </p>
              </div>
            }
            control={
              <div className="flex gap-1">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!!editor}
                  onClick={() => setEditor({ kind: "rotate", entry })}
                >
                  Rotate
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!editor}
                  onClick={() => setEditor({ kind: "delete", entry })}
                >
                  Delete
                </Button>
              </div>
            }
          />
          {editor && editor.kind !== "add" && editor.entry.id === entry.id && form}
        </div>
      ))}
    </SettingsGroup>
  );
}
