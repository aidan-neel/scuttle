import type { ExternalSkill } from "@scuttle/contracts";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";

export function RemoveExternalSkillDialog({
  skill,
  open,
  onOpenChange,
  onRemove,
}: {
  readonly skill: ExternalSkill;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRemove: (options: { readonly force: boolean }) => Promise<void>;
}) {
  const edited = skill.state.kind === "dirty";

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Remove /${skill.id}?`}
      description={
        edited
          ? "This deletes the local copy, including edits that were never committed."
          : "This deletes the local copy. The repository itself is not changed."
      }
      confirmLabel={edited ? "Discard edits and remove" : "Remove"}
      onConfirm={() => onRemove({ force: edited })}
    />
  );
}
