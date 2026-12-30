import {
  Aperture as ApertureIcon,
  Chat as ChatIcon,
  Command as CommandIcon,
  File as FileIcon,
  Folder as FolderIcon,
  Image as ImageIcon,
  Lamp as LampIcon,
  TextAlignLeft as TextAlignLeftIcon,
  Users as UsersIcon,
} from "@mynaui/icons-react";
import { use } from "react";
import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { lensFullContext } from "@scuttle/shared/lens";
import { displayImageSrc } from "@/components/thread/displayImageSrc.ts";
import { useEmbedImageSrc } from "@/components/thread/useAttachmentSrc.ts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { GENERATED_LABEL, type InlineChipLook } from "@/components/ui/InlineChip.tsx";
import { cn } from "@/lib/utils";
import {
  type ComposerEmbed,
  type EmbedOf,
  embedText,
  type FileBadgeTone,
  formatByteSize,
  getFileBadge,
} from "./composerEmbeds.ts";

export interface EmbedChipLook extends InlineChipLook {
  readonly title: string;
}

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

const iconLead = (icon: UiIcon, className?: string) => <Icon icon={icon} className={className} />;

export function FileBadgeMark({
  name,
  className,
}: {
  readonly name: string;
  readonly className?: string;
}) {
  const badge = getFileBadge(name);
  if (!badge) {
    return (
      <Icon
        icon={FileIcon}
        className={cn("inline-block size-[0.9375rem] align-[-0.125rem]", className)}
      />
    );
  }

  return (
    <span
      aria-hidden
      data-label={badge.code}
      className={cn(
        "inline-flex h-4 min-w-4 items-center justify-center rounded-[0.25rem] px-[0.1875rem] align-[-0.1875rem] font-mono text-[0.53125rem] leading-none font-bold tracking-[-0.02em]",
        GENERATED_LABEL,
        BADGE_TONE[badge.tone],
        className,
      )}
    />
  );
}

function ImageLead({ embed }: { readonly embed: EmbedOf<"image"> | EmbedOf<"lens"> }) {
  const { src, onError } = useEmbedImageSrc(embed);
  if (src === undefined) return iconLead(embed.kind === "lens" ? ApertureIcon : ImageIcon);

  return (
    <img
      src={displayImageSrc(src, "chip")}
      alt=""
      draggable={false}
      onError={onError}
      className="inline-block size-[0.9375rem] rounded-[0.1875rem] object-cover align-[-0.1875rem] outline outline-1 -outline-offset-1 outline-white/15"
    />
  );
}

export const imageChipLabel = (imageNumber: number | null) =>
  imageNumber === null ? "Image" : `Image #${imageNumber}`;

const fileLook = (name: string, title: string): EmbedChipLook => ({
  lead: <FileBadgeMark name={name} />,
  label: name,
  tone: "file",
  title,
});

/** How an embed reads as a chip, in the composer and in the sent message. */
export function embedChipLook(embed: ComposerEmbed, imageNumber: number | null): EmbedChipLook {
  switch (embed.kind) {
    case "image":
      return {
        lead: <ImageLead embed={embed} />,
        label: imageChipLabel(imageNumber),
        tone: "accent",
        title: `${embed.name} · ${formatByteSize(embed.sizeBytes)} · click to preview`,
      };
    case "lens": {
      const context = lensFullContext(embed.appName, embed.windowTitle);
      const notes =
        embed.noteCount > 0
          ? `${embed.noteCount} ${embed.noteCount === 1 ? "annotation" : "annotations"}`
          : "capture";
      return {
        lead: <ImageLead embed={embed} />,
        label: embedText(embed),
        tone: "lens",
        title: `Lens · ${context} · ${notes} · click to preview`,
      };
    }
    case "file":
      return fileLook(embed.name, `${embed.name} · ${formatByteSize(embed.sizeBytes)}`);
    case "skill":
      return {
        lead: iconLead(CommandIcon),
        label: embed.command,
        tone: "skill",
        mono: true,
        title: embed.description || embed.name,
      };
    case "command":
      return {
        lead: iconLead(LampIcon),
        label: embed.label,
        tone: "accent",
        mono: true,
        title: "Plan mode: the agent proposes a plan before editing",
      };
    case "snippet":
      return {
        lead: iconLead(TextAlignLeftIcon),
        label: embedText(embed),
        tone: "accent",
        title: `${embed.label} · click to preview`,
      };
    case "context":
      return contextLook(embed);
  }
}

export function AgentMentionIcon({
  avatar,
  className,
}: {
  readonly avatar: BotAvatar;
  readonly className: string;
}) {
  return use(LeadIdentityContext) === null ? (
    <Icon icon={UsersIcon} className={cn("size-4", className)} />
  ) : (
    <BotIdenticon avatar={avatar} size="sm" className={className} />
  );
}

function contextLook(embed: EmbedOf<"context">): EmbedChipLook {
  const title = embed.path ?? (embed.subtitle ? `${embed.label} · ${embed.subtitle}` : embed.label);
  switch (embed.target) {
    case "file":
      return fileLook(embed.label, title);
    case "folder":
      return { lead: iconLead(FolderIcon), label: embed.label, tone: "file", title };
    case "agent":
      return {
        lead: (
          <AgentMentionIcon avatar={embed.avatar} className="inline-block align-[-0.1875rem]" />
        ),
        label: embed.label,
        tone: "neutral",
        title,
      };
    case "thread":
      return { lead: iconLead(ChatIcon), label: embed.label, tone: "neutral", title };
  }
}
