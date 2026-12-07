import { Menu } from "@base-ui/react/menu";
import {
  ChevronRight as ChevronRightIcon,
  Cloud as CloudIcon,
  Cog as CogIcon,
  Login as LoginIcon,
  Logout as LogoutIcon,
  User as UserIcon,
} from "@mynaui/icons-react";
import { type ConnectionState, describeApiError } from "@scuttle/client-runtime";
import type { CloudUser } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { ConnectionStatus } from "@/components/shell/ConnectionStatus.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup, MenuSeparator } from "@/components/ui/Menu.tsx";
import {
  type CloudAccountLoad,
  signedInUser,
  signOutOfCloud,
  useCloudAccount,
} from "@/lib/cloudAccount.ts";
import { accountDisplayName, AccountAvatar, accountSubtitle } from "./AccountAvatar.tsx";
import { SignInDialog } from "./SignInDialog.tsx";

const TRIGGER_CLASS =
  "-ml-1.5 flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-row px-1.5 text-left outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus data-popup-open:bg-(--wash)";

function PlaceholderAvatar({ loading }: { readonly loading: boolean }) {
  if (loading) {
    return <span aria-hidden className="size-6 shrink-0 rounded-full bg-fg/8" />;
  }

  return (
    <span
      aria-hidden
      className="grid size-6 shrink-0 place-items-center rounded-full bg-fg/8 text-fg-muted"
    >
      <Icon icon={UserIcon} className="size-3.5" />
    </span>
  );
}

const identityFor = (load: CloudAccountLoad, user: CloudUser | null) => {
  if (user !== null) {
    return {
      avatar: <AccountAvatar user={user} size="sm" />,
      title: accountDisplayName(user),
      label: `Account: ${accountDisplayName(user)}`,
    };
  }
  if (load.kind === "ready") {
    return {
      avatar: <PlaceholderAvatar loading={false} />,
      title: "Guest",
      label: "Account: guest",
    };
  }

  return {
    avatar: <PlaceholderAvatar loading={load.kind === "loading"} />,
    title: <span className="text-fg-muted">Account</span>,
    label: "Account",
  };
};

function GuestSyncPrompt({ onOpen }: { readonly onOpen: () => void }) {
  return (
    <button
      type="button"
      tabIndex={0}
      onClick={onOpen}
      aria-label="Sync your environments: sign in"
      className="group/sync mb-1.5 flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-row bg-fg/[0.04] pr-1.5 pl-2.5 text-left text-label shadow-[inset_0_0_0_1px_var(--color-edge)] outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus"
    >
      <Icon icon={CloudIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
      <span className="min-w-0 flex-1 truncate text-fg-secondary group-hover/sync:text-fg">
        Sync your environments
      </span>
      <span className="flex shrink-0 items-center text-fg-muted group-hover/sync:text-fg-secondary">
        Sign in
        <Icon icon={ChevronRightIcon} className="size-3.5" />
      </span>
    </button>
  );
}

export function SidebarAccount({
  connection,
  actions,
}: {
  readonly connection: ConnectionState;
  readonly actions: ReactNode;
}) {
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
    <div className="mt-2">
      {isGuest && <GuestSyncPrompt onOpen={() => setSignInOpen(true)} />}
      {signOutError !== null && (
        <p role="alert" className="mb-1.5 px-2 text-label text-danger">
          {signOutError}
        </p>
      )}
      <div className="flex h-9 items-center gap-2 pr-1 pl-2">
        <Menu.Root>
          <Menu.Trigger tabIndex={0} aria-label={identity.label} className={TRIGGER_CLASS}>
            {identity.avatar}
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-label leading-4 text-fg">{identity.title}</span>
              <ConnectionStatus connection={connection} className="flex-none text-meta leading-4" />
            </span>
          </Menu.Trigger>
          <MenuPopup label="Account" side="top" className="w-60">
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
                <Icon icon={LoginIcon} />
                Sign in…
              </Menu.Item>
            )}
            <Menu.Item className={MENU_ITEM_CLASS} onClick={openSettings}>
              <Icon icon={CogIcon} />
              Cloud & Account settings
            </Menu.Item>
            {user !== null && (
              <Menu.Item className={MENU_ITEM_CLASS} onClick={() => void signOut()}>
                <Icon icon={LogoutIcon} />
                Sign out
              </Menu.Item>
            )}
          </MenuPopup>
        </Menu.Root>
        {actions}
      </div>
      <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
    </div>
  );
}
