import type { CloudUser } from "@scuttle/contracts";
import { externalHref } from "@/components/git/gitApi.ts";
import { personDitherUri } from "@/components/ui/ditherPixels.ts";
import { cn } from "@/lib/utils.ts";

type AvatarSize = "sm" | "rail" | "md" | "lg";

const SIZES: Record<AvatarSize, string> = {
  sm: "size-6",
  rail: "size-5.5",
  md: "size-8",
  lg: "size-10",
};

export const accountDisplayName = (user: CloudUser): string => user.name ?? user.login;

export const accountSubtitle = (user: CloudUser): string =>
  user.provider === "email" && user.email !== null ? user.email : `@${user.login} on GitHub`;

export function AccountAvatar({
  user,
  size = "md",
}: {
  readonly user: CloudUser;
  readonly size?: AvatarSize;
}) {
  const src = externalHref(user.avatarUrl);
  if (src !== null) {
    return <img src={src} alt="" className={cn("shrink-0 rounded-full bg-fg/6", SIZES[size])} />;
  }

  return (
    <img
      src={personDitherUri()}
      alt=""
      aria-hidden
      draggable={false}
      className={cn("pixelated shrink-0 rounded-full", SIZES[size])}
    />
  );
}
