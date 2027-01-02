import { Cog as CogIcon } from "@mynaui/icons-react";
import { Link } from "@tanstack/react-router";
import { SidebarAccount } from "@/components/account/SidebarAccount.tsx";
import {
  FOOTER_BUTTON_SIZE,
  footerLinkClass,
  SidebarIconBar,
} from "@/components/captains/sidebar/SidebarIconBar.tsx";
import { QuotaPill } from "@/components/quota/QuotaPill.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { SidebarUpdateBadge } from "./SidebarUpdateBadge.tsx";

interface SidebarFooterProps {
  readonly isSettings: boolean;
  readonly onPrefetchSettings: () => void;
}

/** The badge and gauge load late, so they sit first and never push the page icons. */
export function SidebarFooter({ isSettings, onPrefetchSettings }: SidebarFooterProps) {
  return (
    <SidebarAccount
      actions={
        <>
          <SidebarUpdateBadge className={FOOTER_BUTTON_SIZE} />
          <QuotaPill compact className={FOOTER_BUTTON_SIZE} />
          <SidebarIconBar />
          <Tooltip content="Settings" side="top">
            <Link
              to="/settings/$section"
              params={{ section: "general" }}
              aria-label="Settings"
              aria-current={isSettings ? "page" : undefined}
              tabIndex={0}
              onMouseEnter={onPrefetchSettings}
              onFocus={onPrefetchSettings}
              className={footerLinkClass(isSettings)}
            >
              <Icon icon={CogIcon} />
            </Link>
          </Tooltip>
        </>
      }
    />
  );
}
