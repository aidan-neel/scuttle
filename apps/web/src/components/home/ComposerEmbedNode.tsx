import { Image as ImageIcon, X as XIcon } from "@mynaui/icons-react";
import { useLexicalNodeSelection } from "@lexical/react/useLexicalNodeSelection";
import {
  $applyNodeReplacement,
  DecoratorNode,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical";
import { createContext, type ReactElement, use } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { InlineChip } from "@/components/ui/InlineChip.tsx";
import { cn } from "@/lib/utils";
import {
  type ComposerEmbed,
  embedText,
  restoreComposerEmbed,
  type StoredComposerEmbed,
} from "./composerEmbeds.ts";
import { embedChipLook } from "./embedChipLook.tsx";

type SerializedComposerEmbedNode = Spread<
  { readonly embed: StoredComposerEmbed },
  SerializedLexicalNode
>;

export class ComposerEmbedNode extends DecoratorNode<ReactElement> {
  __embed: ComposerEmbed;

  static override getType(): string {
    return "composer-embed";
  }

  static override clone(node: ComposerEmbedNode): ComposerEmbedNode {
    return new ComposerEmbedNode(node.__embed, node.__key);
  }

  static override importJSON(json: SerializedComposerEmbedNode): ComposerEmbedNode {
    return $createComposerEmbedNode(restoreComposerEmbed(json.embed));
  }

  constructor(embed: ComposerEmbed, key?: NodeKey) {
    super(key);
    this.__embed = embed;
  }

  override exportJSON(): SerializedComposerEmbedNode {
    return { ...super.exportJSON(), embed: this.getEmbed() };
  }

  override createDOM(): HTMLElement {
    const host = document.createElement("span");
    host.setAttribute("spellcheck", "false");
    return host;
  }

  override updateDOM(): false {
    return false;
  }

  override isInline(): true {
    return true;
  }

  override isIsolated(): false {
    return false;
  }

  override isKeyboardSelectable(): true {
    return true;
  }

  override getTextContent(): string {
    return embedText(this.getEmbed());
  }

  getEmbed(): ComposerEmbed {
    return this.getLatest().__embed;
  }

  override decorate(): ReactElement {
    return <InlineEmbedToken embed={this.__embed} nodeKey={this.__key} />;
  }
}

export function $createComposerEmbedNode(embed: ComposerEmbed): ComposerEmbedNode {
  return $applyNodeReplacement(new ComposerEmbedNode(embed));
}

export function $isComposerEmbedNode(
  node: LexicalNode | null | undefined,
): node is ComposerEmbedNode {
  return node instanceof ComposerEmbedNode;
}

interface EmbedTokenActions {
  readonly onPreview: (nodeKey: NodeKey) => void;
  readonly imageNumbers: ReadonlyMap<NodeKey, number>;
}

export const EmbedTokenContext = createContext<EmbedTokenActions>({
  onPreview: () => {},
  imageNumbers: new Map(),
});

/** Numbers the image embeds in document order: Image #1, Image #2, and so on. */
export function numberImageEmbeds(
  embeds: ReadonlyArray<{ readonly nodeKey: NodeKey; readonly embed: ComposerEmbed }>,
): ReadonlyMap<NodeKey, number> {
  const images = embeds.filter(({ embed }) => embed.kind === "image");
  return new Map(images.map(({ nodeKey }, index) => [nodeKey, index + 1]));
}

function InlineEmbedToken({
  embed,
  nodeKey,
}: {
  readonly embed: ComposerEmbed;
  readonly nodeKey: NodeKey;
}) {
  const [isSelected, setSelected, clearSelection] = useLexicalNodeSelection(nodeKey);
  const { onPreview, imageNumbers } = use(EmbedTokenContext);
  const previewable = embed.kind === "image" || embed.kind === "snippet" || embed.kind === "lens";
  const { title, ...look } = embedChipLook(embed, imageNumbers.get(nodeKey) ?? null);

  return (
    <InlineChip
      {...look}
      data-embed-kind={embed.kind}
      data-embed-target={embed.kind === "context" ? embed.target : undefined}
      title={title}
      contentEditable={false}
      spellCheck={false}
      interactive={previewable}
      selected={isSelected}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        if (previewable) {
          onPreview(nodeKey);
          return;
        }
        clearSelection();
        setSelected(true);
      }}
    />
  );
}

export function ComposerUploadStatus({
  uploadingCount,
  uploadError,
  onDismissError,
  messageClassName = "truncate",
}: {
  readonly uploadingCount: number;
  readonly uploadError: string | null;
  readonly onDismissError: () => void;
  readonly messageClassName?: string;
}) {
  if (uploadError) {
    return (
      <span role="alert" className="flex min-w-0 items-center gap-1 px-2 text-meta text-danger">
        <span className={messageClassName}>{uploadError}</span>
        <button
          type="button"
          tabIndex={0}
          aria-label="Dismiss upload error"
          onClick={onDismissError}
          className="cursor-pointer opacity-75 hover:opacity-100"
        >
          <Icon icon={XIcon} className="size-[0.8125rem]" />
        </button>
      </span>
    );
  }
  if (uploadingCount > 0) {
    return (
      <span role="status" className="px-2 text-meta text-fg-muted">
        Uploading image…
      </span>
    );
  }
  return null;
}

export function ComposerDropOverlay({
  active,
  accepts = "Images and text files",
  className,
}: {
  readonly active: boolean;
  readonly accepts?: string;
  readonly className?: string;
}) {
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 rounded-[inherit] bg-raised transition-opacity duration-150 ease-out",
        active ? "opacity-100" : "opacity-0",
        className,
      )}
    >
      <span className="absolute inset-1.5 rounded-canvas border border-dashed border-edge-strong" />
      <Icon icon={ImageIcon} className="mb-1 size-[1.3125rem] text-fg-muted" />
      <span className="text-label text-fg">Drop to attach</span>
      <span className="text-meta text-fg-muted">{accepts}</span>
    </div>
  );
}
