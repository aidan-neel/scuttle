import {
  Chat as ChatIcon,
  X as XIcon,
  Command as CommandIcon,
  File as FileIcon,
  Folder as FolderIcon,
  Lamp as LampIcon,
  Image as ImageIcon,
  TextAlignLeft as TextAlignLeftIcon,
} from "@mynaui/icons-react";
import type { UiIcon } from "@/components/ui/Icon.tsx";
import { useLexicalNodeSelection } from "@lexical/react/useLexicalNodeSelection";
import {
  $applyNodeReplacement,
  DecoratorNode,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical";
import { createContext, type ReactElement, type ReactNode, use, useState } from "react";
import { useEmbedImageSrc } from "@/components/thread/useAttachmentSrc.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { cn } from "@/lib/utils";
import {
  type ComposerEmbed,
  type EmbedOf,
  embedText,
  type FileBadgeTone,
  formatByteSize,
  getFileBadge,
  restoreComposerEmbed,
  type StoredComposerEmbed,
} from "./composerEmbeds.ts";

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
}

export const EmbedTokenContext = createContext<EmbedTokenActions>({ onPreview: () => {} });

const FILE_TEXT = "text-[#56b6e0]";
const NEUTRAL_WASH = "bg-fg/[0.045]";
const HOVER_WASH = "hover:bg-fg/[0.07]";
const MAX_LABEL = 42;
// macOS WebKit spell-checks every DOM text node in an edited paragraph, ignoring spellcheck="false"
// on non-editable descendants. Chip text drawn as generated content has no text node to underline.
const LABEL_CONTENT = "after:content-[attr(data-label)]";

const BADGE_TONE: Record<FileBadgeTone, string> = {
  ts: "bg-[#33445c] text-[#c3d3ea]",
  js: "bg-[#e8c547]/20 text-[#ead58a]",
  rust: "bg-[#dea584]/22 text-[#ebc2a8]",
  md: "bg-fg/[0.12] text-fg-secondary",
  json: "bg-warning/20 text-[#efc983]",
  css: "bg-[#a774e8]/24 text-[#cdb1f3]",
  py: "bg-[#4b8bbe]/28 text-[#a6c8e6]",
  shell: "bg-success/20 text-[#93d9ab]",
  data: "bg-fg/[0.1] text-fg-muted",
};

const clip = (label: string) =>
  label.length > MAX_LABEL ? `${label.slice(0, MAX_LABEL - 1).trimEnd()}…` : label;

const iconLead = (icon: UiIcon, tone: string) => (
  <Icon icon={icon} className={cn("inline-block size-[0.9375rem] align-[-0.125rem]", tone)} />
);

export function FileBadgeMark({
  name,
  className,
}: {
  readonly name: string;
  readonly className?: string;
}) {
  const badge = getFileBadge(name);
  if (!badge) return iconLead(FileIcon, cn("text-fg-muted", className));
  return (
    <span
      aria-hidden
      data-label={badge.code}
      className={cn(
        "inline-flex h-4 min-w-4 items-center justify-center rounded-[0.25rem] px-[0.1875rem] align-middle font-mono text-[0.53125rem] leading-none font-bold tracking-[-0.02em]",
        LABEL_CONTENT,
        BADGE_TONE[badge.tone],
        className,
      )}
    />
  );
}

interface TokenLook {
  readonly lead: ReactNode;
  readonly label: string;
  readonly labelClass: string;
  readonly wash: string;
  readonly title: string;
}

function ImageLead({ embed }: { readonly embed: EmbedOf<"image"> }) {
  const src = useEmbedImageSrc(embed);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (src === undefined || src === failedSrc) return iconLead(ImageIcon, "text-fg-muted");

  return (
    <img
      src={src}
      alt=""
      draggable={false}
      onError={() => setFailedSrc(src)}
      className="inline-block size-[1.125rem] rounded-[0.25rem] object-cover align-[-0.25rem] outline outline-1 -outline-offset-1 outline-white/15"
    />
  );
}

function tokenLook(embed: ComposerEmbed): TokenLook {
  switch (embed.kind) {
    case "image":
      return {
        lead: <ImageLead embed={embed} />,
        label: embed.name,
        labelClass: "text-fg-secondary",
        wash: HOVER_WASH,
        title: `${embed.name} · ${formatByteSize(embed.sizeBytes)} · click to preview`,
      };
    case "file":
      return {
        lead: <FileBadgeMark name={embed.name} />,
        label: embed.name,
        labelClass: FILE_TEXT,
        wash: "hover:bg-fg/[0.06]",
        title: `${embed.name} · ${formatByteSize(embed.sizeBytes)}`,
      };
    case "skill":
      return {
        lead: iconLead(CommandIcon, "text-claude"),
        label: embed.command,
        labelClass: "font-mono text-[0.84375rem] text-claude",
        wash: "bg-claude/[0.1]",
        title: embed.description || embed.name,
      };
    case "command":
      return {
        lead: iconLead(LampIcon, "text-input"),
        label: embed.label,
        labelClass: "font-mono text-[0.84375rem] text-input",
        wash: "bg-input/[0.1]",
        title: "Plan mode: the agent proposes a plan before editing",
      };
    case "snippet":
      return {
        lead: iconLead(TextAlignLeftIcon, "text-fg-muted"),
        label: embedText(embed),
        labelClass: "text-fg-secondary",
        wash: cn(NEUTRAL_WASH, HOVER_WASH),
        title: `${embed.label} · click to preview`,
      };
    case "context":
      return contextLook(embed);
  }
}

function contextLook(embed: EmbedOf<"context">): TokenLook {
  const title = embed.path ?? (embed.subtitle ? `${embed.label} · ${embed.subtitle}` : embed.label);
  switch (embed.target) {
    case "file":
      return {
        lead: <FileBadgeMark name={embed.label} />,
        label: embed.label,
        labelClass: FILE_TEXT,
        wash: "hover:bg-fg/[0.06]",
        title,
      };
    case "folder":
      return {
        lead: iconLead(FolderIcon, "text-[#56b6e0]/80"),
        label: embed.label,
        labelClass: FILE_TEXT,
        wash: "hover:bg-fg/[0.06]",
        title,
      };
    case "agent":
      return {
        lead: (
          <BotIdenticon
            avatar={embed.avatar}
            size="sm"
            still
            className="inline-block align-[-0.1875rem]"
          />
        ),
        label: embed.label,
        labelClass: "font-medium text-fg",
        wash: NEUTRAL_WASH,
        title,
      };
    case "thread":
      return {
        lead: iconLead(ChatIcon, "text-fg-muted"),
        label: embed.label,
        labelClass: "text-fg-secondary",
        wash: NEUTRAL_WASH,
        title,
      };
  }
}

function InlineEmbedToken({
  embed,
  nodeKey,
}: {
  readonly embed: ComposerEmbed;
  readonly nodeKey: NodeKey;
}) {
  const [isSelected, setSelected, clearSelection] = useLexicalNodeSelection(nodeKey);
  const { onPreview } = use(EmbedTokenContext);
  const previewable = embed.kind === "image" || embed.kind === "snippet";
  const look = tokenLook(embed);

  return (
    <span
      data-embed-kind={embed.kind}
      data-embed-target={embed.kind === "context" ? embed.target : undefined}
      title={look.title}
      contentEditable={false}
      spellCheck={false}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        if (previewable) {
          onPreview(nodeKey);
          return;
        }
        clearSelection();
        setSelected(true);
      }}
      className={cn(
        "rounded-[0.25rem] py-px leading-none whitespace-nowrap transition-[background-color,box-shadow] duration-(--dur-hover) select-none",
        look.wash.startsWith("hover:") ? "px-[0.125rem]" : "mx-px px-[0.1875rem]",
        previewable ? "cursor-pointer" : "cursor-default",
        look.wash,
        isSelected && "bg-fg/[0.11] shadow-[0_0_0_1px_var(--color-input)]",
      )}
    >
      {look.lead}
      <span data-label={clip(look.label)} className={cn("ml-1", LABEL_CONTENT, look.labelClass)} />
    </span>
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
        "pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 rounded-composer bg-raised transition-opacity duration-150 ease-out",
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
