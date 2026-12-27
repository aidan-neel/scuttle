import {
  Bell as BellIcon,
  CloudOff as CloudOffIcon,
  FileText as FileIcon,
  Paperclip as PaperclipIcon,
  Link as LinkIcon,
  Users as UsersIcon,
} from "@mynaui/icons-react";
import type { ForgeKind } from "@scuttle/contracts";
import { FORGE_NAME } from "@/components/git/ForgeLogo.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { inSentence } from "./moveSubject.ts";
import type { MovePreview } from "./useMovePreview.ts";

export interface MoveNote {
  readonly icon: UiIcon;
  readonly text: string;
}

const count = (total: number, noun: string) => `${total} ${noun}${total === 1 ? "" : "s"}`;

const uncommittedNote = (files: number, commits: number, machine: string): MoveNote | null => {
  const left = [
    ...(files > 0 ? [count(files, "uncommitted file")] : []),
    ...(commits > 0 ? [count(commits, "unpushed commit")] : []),
  ];
  if (left.length === 0) return null;
  const stay = files + commits === 1 ? "stays" : "stay";

  return { icon: FileIcon, text: `${left.join(" and ")} ${stay} on ${machine}.` };
};

interface MoveNotesInput {
  readonly preview: MovePreview;
  readonly sourceName: string;
  readonly syncedAt: string | null;
  readonly destination: {
    readonly name: string;
    readonly signedOutForges: ReadonlyArray<ForgeKind>;
  } | null;
}

/** What the schedules and pull request watches that move along still need. */
const dutyNotes = (
  { webhooks, triagesIssues }: Extract<MovePreview, { kind: "ready" }>,
  machine: string,
  destination: MoveNotesInput["destination"],
): ReadonlyArray<MoveNote> => {
  const target = destination && inSentence(destination.name);
  const signedOut = destination?.signedOutForges.map((forge) => FORGE_NAME[forge]) ?? [];

  return [
    ...(webhooks > 0
      ? [{ icon: LinkIcon, text: `Webhooks still arrive through ${machine}, so keep it online.` }]
      : []),
    ...(target && signedOut.length > 0
      ? [
          {
            icon: BellIcon,
            text: `Pull request watches wait until you sign in to ${signedOut.join(" and ")} on ${target}.`,
          },
        ]
      : []),
    ...(target && triagesIssues
      ? [{ icon: BellIcon, text: `Issue triage uses the issues and GitHub sync on ${target}.` }]
      : []),
  ];
};

/** What the user should know before moving away from `sourceName`, and nothing when all travels. */
export const moveNotes = ({
  preview,
  sourceName,
  syncedAt,
  destination,
}: MoveNotesInput): ReadonlyArray<MoveNote> => {
  const machine = inSentence(sourceName);
  if (syncedAt !== null) {
    return [
      {
        icon: CloudOffIcon,
        text: `${sourceName} is offline. This continues from ${syncedAt}. Newer work stays there. Schedules and pull request watches follow, and running workers report back once it’s online.`,
      },
    ];
  }
  if (preview.kind === "unreachable") {
    return [
      {
        icon: CloudOffIcon,
        text: `${sourceName} is offline. This continues from the last move. Newer work stays there, and running workers report back once it’s online.`,
      },
    ];
  }
  if (preview.kind !== "ready") return [];

  const { activeWorkers, uncommittedFiles, unpushedCommits, queuedWithAttachments } = preview;
  const left = uncommittedNote(uncommittedFiles, unpushedCommits, machine);
  const workers: MoveNote = {
    icon: UsersIcon,
    text:
      activeWorkers === 1
        ? `1 worker keeps running on ${machine} and still reports back.`
        : `${activeWorkers} workers keep running on ${machine} and still report back.`,
  };

  const attachments: MoveNote = {
    icon: PaperclipIcon,
    text: `Attachments on ${count(queuedWithAttachments, "queued message")} stay on ${machine}.`,
  };

  return [
    ...(activeWorkers > 0 ? [workers] : []),
    ...(left ? [left] : []),
    ...(queuedWithAttachments > 0 ? [attachments] : []),
    ...dutyNotes(preview, machine, destination),
  ];
};

export function MoveNotes({ notes }: { readonly notes: ReadonlyArray<MoveNote> }) {
  return (
    <ul
      aria-label="Before you move"
      aria-live="polite"
      className="flex flex-col gap-2 px-5 pb-4 empty:hidden"
    >
      {notes.map(({ icon, text }) => (
        <li key={text} className="flex gap-2.5 text-label leading-5 text-pretty text-fg-secondary">
          <span className="grid h-5 shrink-0 place-items-center text-fg-muted">
            <Icon icon={icon} className="size-4" />
          </span>
          {text}
        </li>
      ))}
    </ul>
  );
}
