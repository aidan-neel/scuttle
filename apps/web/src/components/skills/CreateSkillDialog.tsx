import { describeApiError } from "@scuttle/client-runtime";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert, DialogShell, DialogTitle } from "@/components/ui/DialogShell.tsx";

interface CreateSkillDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreate: (input: {
    readonly id: string;
    readonly content: string;
    readonly openWithAgent: boolean;
  }) => Promise<void>;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

const toSlug = (raw: string): string =>
  raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

const buildSkillMarkdown = (id: string, description: string, body: string): string => {
  const safeDesc = description.trim().replace(/\r?\n/g, " ");
  const trimmedBody = body.trim();
  const heading = id
    .split("-")
    .map((part) => (part.length > 0 ? part[0]!.toUpperCase() + part.slice(1) : ""))
    .join(" ");

  return [
    "---",
    `name: ${id}`,
    `description: ${safeDesc}`,
    "---",
    "",
    trimmedBody.length > 0
      ? trimmedBody
      : `# ${heading}\n\nDescribe the workflow, rules, and verification steps here.`,
    "",
  ].join("\n");
};

export function CreateSkillDialog({ open, onOpenChange, onCreate }: CreateSkillDialogProps) {
  const [nameInput, setNameInput] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const slug = toSlug(nameInput);
  const canSubmit = SLUG_RE.test(slug) && description.trim().length > 0 && !busy;

  const reset = () => {
    setNameInput("");
    setDescription("");
    setBody("");
    setError(null);
  };

  const close = () => {
    if (busy) return;
    reset();
    onOpenChange(false);
  };

  const submitSkill = async (openWithAgent: boolean) => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const content = buildSkillMarkdown(slug, description, body);
      await onCreate({ id: slug, content, openWithAgent });
      reset();
      onOpenChange(false);
    } catch (cause: unknown) {
      setError(describeApiError(cause, "Could not create the skill."));
    } finally {
      setBusy(false);
    }
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitSkill(false);
  };

  return (
    <DialogShell
      open={open}
      className="top-[12vh] max-h-[78vh] w-[min(34rem,calc(100vw-2rem))]"
      onOpenChange={(next) => {
        if (!next) close();
        else onOpenChange(true);
      }}
    >
      <form onSubmit={handleFormSubmit}>
        <div className="flex flex-col gap-4 px-5 pt-5 pb-2">
          <div className="flex items-center justify-between gap-2">
            <DialogTitle>New skill</DialogTitle>
            {slug.length > 0 && (
              <code className="rounded-chip bg-fg/6 px-2 py-0.5 font-mono text-meta text-fg-muted">
                /scuttle:{slug}
              </code>
            )}
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-meta font-medium text-fg-secondary">Name</span>
            <input
              type="text"
              value={nameInput}
              autoFocus
              disabled={busy}
              onChange={(event) => setNameInput(event.target.value)}
              placeholder="release-notes"
              className="h-9 w-full rounded-control bg-chrome px-3 font-mono text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus disabled:opacity-50"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-meta font-medium text-fg-secondary">Description</span>
            <input
              type="text"
              value={description}
              disabled={busy}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="When should agents load this skill?"
              className="h-9 w-full rounded-control bg-chrome px-3 text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus disabled:opacity-50"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-meta font-medium text-fg-secondary">
              Instructions <span className="font-normal text-fg-faint">(Markdown, optional)</span>
            </span>
            <textarea
              rows={7}
              value={body}
              disabled={busy}
              onChange={(event) => setBody(event.target.value)}
              placeholder={"# Steps\n\n1. Inspect the diff\n2. Verify behavior before reporting"}
              className="w-full resize-y rounded-control bg-chrome p-3 font-mono text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus disabled:opacity-50"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2 py-4 pr-4 pl-5">
          <div className="min-w-0 flex-1">{error !== null && <DialogAlert message={error} />}</div>
          <Button type="button" variant="ghost" size="dialog" disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="dialog"
            disabled={!canSubmit}
            onClick={() => void submitSkill(true)}
          >
            Create &amp; draft with agent
          </Button>
          <Button type="submit" variant="primary" size="dialog" disabled={!canSubmit}>
            Create skill
          </Button>
        </div>
      </form>
    </DialogShell>
  );
}
