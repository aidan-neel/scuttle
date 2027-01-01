import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { Dialog } from "@base-ui/react/dialog";
import { File as FileIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { CheckoutFile } from "@scuttle/contracts";
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTheme } from "@/components/settings/preferences.ts";
import { CODE_PILL, CodePill } from "@/components/ui/CodePill.tsx";
import { DialogCloseButton, DialogShell, DialogTitle } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils";
import { useHighlightedCode } from "./codeHighlight.ts";
import { INLINE_ICON_CLASS } from "./HoverCard.tsx";
import { formatRepoFileRef, parseRepoFileRef, type RepoFileRef } from "./repoFileRefs.ts";

type OpenCheckoutFile = (ref: RepoFileRef) => void;

const CheckoutFileContext = createContext<OpenCheckoutFile | null>(null);

type FileLoad =
  | { readonly kind: "loading"; readonly key: string }
  | { readonly kind: "loaded"; readonly key: string; readonly file: CheckoutFile }
  | { readonly kind: "failed"; readonly key: string; readonly message: string };

const extensionOf = (path: string): string | undefined => {
  const dot = path.lastIndexOf(".");
  return dot > 0 ? path.slice(dot + 1) : undefined;
};

function FileLines({ file, line }: { readonly file: CheckoutFile; readonly line: number | null }) {
  const { appearance } = useTheme();
  const preRef = useRef<HTMLPreElement>(null);
  const tokens = useHighlightedCode(
    preRef,
    file.content,
    extensionOf(file.path),
    appearance,
    false,
  );
  const targetRef = useRef<HTMLDivElement>(null);
  const lines = file.content.split("\n");

  useLayoutEffect(() => {
    targetRef.current?.scrollIntoView({ block: "center" });
  }, [file]);

  return (
    <pre ref={preRef} className="min-w-max py-2 font-mono text-[0.75rem] leading-[1.6] text-fg">
      {lines.map((text, index) => {
        const number = index + 1;
        const target = number === line;
        return (
          <div
            key={index}
            ref={target ? targetRef : undefined}
            data-file-line={number}
            data-target-line={target ? "" : undefined}
            className={cn("flex pr-4", target && "bg-(--code-pill-bg)")}
          >
            <span className="w-12 shrink-0 pr-3 text-right text-fg-faint select-none tabular-nums">
              {number}
            </span>
            <span className="whitespace-pre">
              {tokens?.[index]?.map((token, tokenIndex) => (
                <span key={tokenIndex} style={{ color: token.color }}>
                  {token.content}
                </span>
              )) ?? text}
            </span>
          </div>
        );
      })}
    </pre>
  );
}

export function CheckoutFileBody({
  threadId,
  target,
}: {
  readonly threadId: string;
  readonly target: RepoFileRef;
}) {
  const workspace = useWorkspaceTarget();
  const key = `${threadId}\0${target.path}`;
  const [load, setLoad] = useState<FileLoad>({ kind: "loading", key });

  useEffect(() => {
    let active = true;
    void getPlatformApi(workspace)
      .then((api) => api.readCheckoutFile(threadId, target.path))
      .then((file) => {
        if (active) setLoad({ kind: "loaded", key, file });
      })
      .catch((cause: unknown) => {
        if (active) {
          setLoad({
            kind: "failed",
            key,
            message: describeApiError(cause, "Could not open the file."),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [threadId, target.path, key, workspace]);

  if (load.key !== key || load.kind === "loading") {
    return <p className="px-5 py-4 text-label text-fg-muted">Opening…</p>;
  }
  if (load.kind === "failed") {
    return (
      <p role="alert" className="px-5 py-4 text-label text-danger">
        {load.message}
      </p>
    );
  }

  return (
    <>
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain border-t border-line/60">
        <FileLines file={load.file} line={target.line} />
      </div>
      {load.file.truncated && (
        <p className="border-t border-line/60 px-5 py-2 text-meta text-fg-faint">
          Showing the first 512 KB of {Math.ceil(load.file.sizeBytes / 1024)} KB.
        </p>
      )}
    </>
  );
}

/** Lets inline repo paths in the transcript open a read-only view of the thread's checkout. */
export function CheckoutFileProvider({
  threadId,
  children,
}: {
  readonly threadId: string;
  readonly children: ReactNode;
}) {
  const [target, setTarget] = useState<RepoFileRef | null>(null);
  const [open, setOpen] = useState(false);

  const openFile = (ref: RepoFileRef) => {
    setTarget(ref);
    setOpen(true);
  };

  return (
    <CheckoutFileContext value={openFile}>
      {children}
      <DialogShell
        open={open}
        onOpenChange={setOpen}
        onExitComplete={() => setTarget(null)}
        className="inset-y-[max(1rem,6vh)] max-h-[46rem] w-[min(56rem,calc(100vw-2rem))]"
      >
        <DialogCloseButton />
        {target !== null && (
          <div data-file-viewer={target.path} className="flex min-h-0 flex-1 flex-col">
            <div className="space-y-0.5 px-5 pt-3.5 pr-12 pb-3">
              <DialogTitle className="flex min-w-0 items-center gap-2 font-mono text-[0.8125rem]">
                <Icon icon={FileIcon} className="size-3.5 shrink-0 text-fg-muted" />
                <span className="truncate">{formatRepoFileRef(target)}</span>
              </DialogTitle>
              <Dialog.Description className="text-meta text-fg-faint">
                Read-only, from this thread's checkout.
              </Dialog.Description>
            </div>
            <CheckoutFileBody threadId={threadId} target={target} />
          </div>
        )}
      </DialogShell>
    </CheckoutFileContext>
  );
}

const INLINE_CODE = "text-[0.8125rem] text-fg";

/** Inline code from a reply, shown as a file chip when it names a file in the thread's checkout. */
export function InlineCode({ text }: { readonly text: string }) {
  const openFile = use(CheckoutFileContext);
  const fileRef = openFile === null ? null : parseRepoFileRef(text);
  if (openFile === null || fileRef === null)
    return <CodePill className={INLINE_CODE}>{text}</CodePill>;

  const onKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openFile(fileRef);
  };

  return (
    <span
      role="button"
      tabIndex={0}
      data-file-chip={fileRef.path}
      title={`Open ${formatRepoFileRef(fileRef)}`}
      onClick={() => openFile(fileRef)}
      onKeyDown={onKeyDown}
      className={cn(
        CODE_PILL,
        INLINE_CODE,
        "inline cursor-pointer underline decoration-fg/20 underline-offset-2 outline-none transition-colors duration-(--dur-hover) hover:decoration-fg/60 focus-visible:shadow-focus",
      )}
    >
      <Icon icon={FileIcon} className={cn(INLINE_ICON_CLASS, "text-fg-muted")} />
      {text}
    </span>
  );
}
