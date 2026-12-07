import type { CloudUser } from "@scuttle/contracts";
import { externalHref } from "@/components/git/gitApi.ts";
import { cn } from "@/lib/utils.ts";

type AvatarSize = "sm" | "md" | "lg";

const SIZES: Record<AvatarSize, string> = {
  sm: "size-6 text-meta",
  md: "size-8 text-label",
  lg: "size-10 text-body",
};

export const accountDisplayName = (user: CloudUser): string => user.name ?? user.login;

export const accountSubtitle = (user: CloudUser): string =>
  user.provider === "email" && user.email !== null ? user.email : `@${user.login} on GitHub`;

const initialOf = (user: CloudUser): string =>
  accountDisplayName(user).trim().slice(0, 1).toUpperCase() || "?";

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
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full bg-avatar font-medium text-on-avatar",
        SIZES[size],
      )}
    >
      {initialOf(user)}
    </span>
  );
}
