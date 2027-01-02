import { Menu } from "@base-ui/react/menu";
import { Cog as CogIcon, Login as LoginIcon, Logout as LogoutIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { CloudUser } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { LazySignInDialog } from "@/components/shell/lazyDialogs.ts";
import { personDitherUri } from "@/components/ui/ditherPixels.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { MENU_ITEM_CLASS, MenuPopup, MenuSeparator } from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import {
  type CloudAccountLoad,
  signedInUser,
  signOutOfCloud,
  useCloudAccount,
} from "@/lib/cloudAccount.ts";
import { accountDisplayName, AccountAvatar, accountSubtitle } from "./AccountAvatar.tsx";

const TRIGGER_CLASS =
  "grid size-7 shrink-0 cursor-pointer place-items-center rounded-row outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/8 focus-visible:shadow-focus data-popup-open:bg-fg/12 [&>img]:size-6 [&>img]:rounded-row";

const AVATAR_SIZE = "size-[1.375rem]";

function PlaceholderAvatar({ loading }: { readonly loading: boolean }) {
  if (loading) {
    return <span aria-hidden className={`${AVATAR_SIZE} shrink-0 rounded-full bg-fg/8`} />;
  }

  return (
    <img
      src={personDitherUri()}
      alt=""
      aria-hidden
      draggable={false}
      className={`pixelated ${AVATAR_SIZE} shrink-0 rounded-full`}
    />
  );
}

const identityFor = (load: CloudAccountLoad, user: CloudUser | null) => {
  if (user !== null) {
    const name = accountDisplayName(user);
    return {
      avatar: <AccountAvatar user={user} size="rail" />,
      name,
      label: `Account: ${name}`,
    };
  }
  if (load.kind === "ready") {
    return {
      avatar: <PlaceholderAvatar loading={false} />,
      name: "Guest",
      label: "Account: guest",
    };
  }

  return {
    avatar: <PlaceholderAvatar loading={load.kind === "loading"} />,
    name: "Account",
    label: "Account",
  };
};

export function SidebarAccount({ actions }: { readonly actions: ReactNode }) {
  const load = useCloudAccount();
  const user = signedInUser(load);
  const navigate = useNavigate();
  const [signInOpen, setSignInOpen] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const isGuest = load.kind === "ready" && user === null;
  const identity = identityFor(load, user);

  const openSettings = () => {
    void navigate({ to: "/settings/$section", params: { section: "cloud" } });
  };

  const signOut = async () => {
    setSignOutError(null);
    try {
      await signOutOfCloud();
    } catch (error) {
      setSignOutError(describeApiError(error, "Could not sign out."));
    }
  };

  return (
    <div className="mt-1 shrink-0 pt-1">
      {signOutError !== null && (
        <p role="alert" className="mb-1.5 px-2 text-label text-danger">
          {signOutError}
        </p>
      )}
      <div
        data-sidebar-footer=""
        className="@container flex h-10 items-center justify-between pr-1 pl-1.5"
      >
        <Menu.Root modal={false}>
          <Tooltip content={identity.name}>
            <Menu.Trigger tabIndex={0} aria-label={identity.label} className={TRIGGER_CLASS}>
              {identity.avatar}
            </Menu.Trigger>
          </Tooltip>
          <MenuPopup label="Account" side="top" align="start" className="w-60">
            {user !== null && (
              <>
                <div className="px-2 pt-1 pb-1.5">
                  <div className="truncate text-label text-fg">{accountDisplayName(user)}</div>
                  <div className="truncate text-meta text-fg-muted">{accountSubtitle(user)}</div>
                </div>
                <MenuSeparator />
              </>
            )}
            {isGuest && (
              <Menu.Item className={MENU_ITEM_CLASS} onClick={() => setSignInOpen(true)}>
                <Icon icon={LoginIcon} className="text-fg-muted" />
                Sign in…
              </Menu.Item>
            )}
            <Menu.Item className={MENU_ITEM_CLASS} onClick={openSettings}>
              <Icon icon={CogIcon} className="text-fg-muted" />
              Connect & Account settings
            </Menu.Item>
            {user !== null && (
              <Menu.Item className={MENU_ITEM_CLASS} onClick={() => void signOut()}>
                <Icon icon={LogoutIcon} className="text-fg-muted" />
                Sign out
              </Menu.Item>
            )}
          </MenuPopup>
        </Menu.Root>
        <div className="flex min-w-0 items-center justify-end @min-[18rem]:gap-1">{actions}</div>
      </div>
      <LazyMount when={signInOpen} onDismiss={() => setSignInOpen(false)}>
        <LazySignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
      </LazyMount>
    </div>
  );
}
