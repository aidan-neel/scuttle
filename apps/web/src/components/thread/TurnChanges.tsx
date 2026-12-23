import { ChevronRight, GitCommit } from "@mynaui/icons-react";
import type { ThreadCheckpoint } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";

export function TurnChanges({ checkpoint }: { readonly checkpoint: ThreadCheckpoint }) {
  const { filesChanged, files } = checkpoint;
  const label = filesChanged === 1 ? "1 file changed" : `${filesChanged} files changed`;

  if (!files?.length) {
    return <p className="mt-2 px-2 text-meta text-fg-muted">{label}</p>;
  }

  return (
    <details className="group/files mt-1 text-meta text-fg-muted">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-chip px-2 py-1 outline-none hover:text-fg focus-visible:shadow-focus [&::-webkit-details-marker]:hidden">
        <Icon icon={GitCommit} className="size-4" />
        {label}
        <Icon icon={ChevronRight} className="size-3 group-open/files:rotate-90" />
      </summary>
      <ul className="max-h-60 max-w-lg overflow-y-auto px-2 py-1">
        {files.map((file) => (
          <li key={file.path} className="flex items-baseline gap-2 py-1 tabular-nums">
            <bdi className="min-w-0 flex-1 text-fg-secondary wrap-anywhere">{file.path}</bdi>
            <span className="text-success">+{file.insertions}</span>
            <span className="text-danger">−{file.deletions}</span>
          </li>
        ))}
        {filesChanged > files.length && <li>{filesChanged - files.length} more files</li>}
      </ul>
    </details>
  );
}
