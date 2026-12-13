import { Plus } from "@mynaui/icons-react";
import type {
  CustomModelRole,
  ModelSelection,
  ModelTierSource,
  ProviderSnapshot,
  ResolvedModelTiers,
} from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import {
  DialogShell,
  DialogTitle,
  DialogFooter,
  DialogCloseButton,
} from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { RolePicker } from "./RolePicker.tsx";
import { SettingsGroup } from "./primitives.tsx";
import { inheritedSourceLabel } from "./SeatGroupRow.tsx";

interface Props {
  readonly children?: ReactNode;
  readonly roles: ResolvedModelTiers["customRoles"];
  readonly local: ReadonlyArray<CustomModelRole>;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly scope: ModelTierSource;
  readonly onChange: (roles: ReadonlyArray<CustomModelRole>) => void;
}

type Action = { kind: "create" } | { kind: "edit" | "remove"; role: CustomModelRole };

const field =
  "mt-1.5 block h-9 w-full rounded-control border border-edge bg-panel px-3 text-body text-fg outline-none focus-visible:shadow-focus";

export function CustomRolesGroup({ roles, local, providers, scope, onChange, children }: Props) {
  const [action, setAction] = useState<Action | null>(null);
  const close = () => setAction(null);
  const full = local.length >= 32;
  const save = (role: CustomModelRole) => {
    onChange(
      local.some((item) => item.key === role.key)
        ? local.map((item) => (item.key === role.key ? role : item))
        : [...local, role],
    );
    close();
  };
  return (
    <SettingsGroup
      title="Task roles"
      action={
        <Button
          variant="primary"
          size="sm"
          disabled={full}
          onClick={() => setAction({ kind: "create" })}
        >
          <Icon icon={Plus} className="size-3.5" /> Add role
        </Button>
      }
    >
      {children}
      <h3 className="bg-fg/[0.035] px-4 py-1.5 text-meta font-medium text-fg-muted">Custom</h3>
      {full && (
        <p className="px-4 py-2 text-label text-fg-muted">All 32 roles in this scope are in use.</p>
      )}
      {!roles.length && (
        <p className="px-4 py-3 text-label text-fg-muted">
          Give tasks like writing docs or fixing flaky tests their own model.
        </p>
      )}
      {roles.map(({ source, ...role }) => {
        const inherited = inheritedSourceLabel(source, scope);
        return (
          <div key={role.key} className="flex flex-wrap items-center gap-2 px-4 py-3">
            <div className="min-w-0 flex-1 basis-40 break-words">
              <div className="text-body text-fg">
                {role.name}{" "}
                {inherited && (
                  <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted">
                    {inherited}
                  </span>
                )}
              </div>
              <p className="text-label text-fg-muted">{role.description}</p>
            </div>
            <div className="flex max-w-full items-center gap-1">
              {full && inherited ? (
                <span className="text-label">{role.selection.model}</span>
              ) : (
                <RolePicker
                  label={role.name}
                  selection={role.selection}
                  providers={providers}
                  onChange={(selection) => save({ ...role, selection })}
                />
              )}
              <Button
                variant="ghost"
                size="sm"
                disabled={!!inherited && full}
                onClick={() => setAction({ kind: "edit", role })}
              >
                {inherited ? "Override" : "Edit"}
              </Button>
            </div>
          </div>
        );
      })}
      {action?.kind === "remove" && (
        <ConfirmDialog
          open
          onOpenChange={close}
          title={"Remove " + action.role.name + "?"}
          description="This removes the role from this scope. Any inherited version will apply again."
          confirmLabel="Remove"
          onConfirm={() => onChange(local.filter((item) => item.key !== action.role.key))}
        />
      )}
      {action && action.kind !== "remove" && (
        <RoleEditor
          roles={roles}
          providers={providers}
          initial={action.kind === "create" ? null : action.role}
          onSave={save}
          onClose={close}
          onRemove={(role) => setAction({ kind: "remove", role })}
          local={local}
        />
      )}
    </SettingsGroup>
  );
}

function RoleEditor({
  roles,
  initial,
  local,
  providers,
  onSave,
  onClose,
  onRemove,
}: Pick<Props, "roles" | "local" | "providers"> & {
  readonly initial: CustomModelRole | null;
  readonly onSave: (role: CustomModelRole) => void;
  readonly onClose: () => void;
  readonly onRemove: (role: CustomModelRole) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [selection, setSelection] = useState<ModelSelection | null>(initial?.selection ?? null);
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const key = initial?.key ?? "custom:" + slug;
  const duplicate = roles.some(
    (role) =>
      role.key !== initial?.key &&
      (role.key === key || role.name.toLowerCase() === name.trim().toLowerCase()),
  );
  const error = duplicate
    ? "This role already exists."
    : !initial && name.trim() && !/^[a-z]/.test(slug)
      ? "Use a name starting with a letter from A to Z."
      : null;
  const valid = !!(name.trim() && description.trim() && selection && !error);
  const owned = local.some((role) => role.key === initial?.key);
  return (
    <DialogShell
      open
      onOpenChange={onClose}
      className="top-[16vh] max-h-[80dvh] w-[min(26rem,94vw)]"
    >
      <div className="flex items-center justify-between px-5 pt-4">
        <DialogTitle>
          {!initial ? "Add custom role" : owned ? "Edit role" : "Override role"}
        </DialogTitle>
        <DialogCloseButton />
      </div>
      <form
        className="overflow-auto"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && selection)
            onSave({ key, name: name.trim(), description: description.trim(), selection });
        }}
      >
        <div className="space-y-4 p-5 text-label text-fg-secondary">
          <label className="block">
            Role name
            <input
              className={field}
              required
              maxLength={40}
              placeholder="Documentation"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {error ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : (
            name.trim() && (
              <p className="text-meta text-fg-muted">
                Delegation key <code>{key}</code>
              </p>
            )
          )}
          <label className="block">
            When to use
            <input
              required
              className={field}
              maxLength={160}
              placeholder="Write guides and update API references"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <div className="flex items-center justify-between gap-2">
            Model
            <ModelPicker
              providers={providers}
              variant="field"
              selection={selection}
              placeholder="Choose model"
              onChange={setSelection}
            />
          </div>
        </div>
        <DialogFooter>
          {owned && initial && (
            <Button
              type="button"
              variant="ghost"
              className="text-danger"
              onClick={() => onRemove(initial)}
            >
              Remove
            </Button>
          )}
          <span className="flex-1" />
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!valid}>
            {initial ? "Save changes" : "Add role"}
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}
