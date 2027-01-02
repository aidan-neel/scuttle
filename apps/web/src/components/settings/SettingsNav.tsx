import { ArrowLeft as ArrowLeftIcon } from "@mynaui/icons-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useLeaveSettings } from "@/components/shell/settingsNavigation.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { preloadSettingsSection } from "./lazySections.ts";
import { SearchField } from "./primitives.tsx";
import { ALL_SECTIONS, type SectionEntry, type SectionId } from "./sections.ts";
import { filterSettingsGroups, matchingGroupAnchor } from "./sectionSearch.ts";

const ITEM =
  "group/item relative flex h-[1.875rem] items-center gap-2 rounded-row px-2 text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus";

const groupHash = (section: SectionEntry, query: string) => {
  const anchor = matchingGroupAnchor(section, query);

  return anchor === undefined ? {} : { hash: anchor, hashScrollIntoView: false };
};

export function SettingsSidebarNav({ active }: { readonly active: SectionId }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const groups = filterSettingsGroups(query);
  const first = groups[0]?.sections[0];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      <SearchField
        value={query}
        onChange={setQuery}
        placeholder="Search settings"
        className="h-8 bg-fg/[0.045] pr-1.5 pl-2 ring-1 ring-edge ring-inset focus-within:bg-fg/[0.06] focus-within:ring-edge-strong hover:bg-fg/[0.06]"
        onEnter={() => {
          if (first === undefined) return;
          void navigate({
            to: "/settings/$section",
            params: { section: first.id },
            ...groupHash(first, query),
          });
        }}
      />
      <nav
        aria-label="Settings"
        className="scrollbar-none relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pt-2 pb-4 mask-[linear-gradient(to_bottom,transparent,black_8px,black_calc(100%-24px),transparent)]"
      >
        {groups.map((group) => (
          <div key={group.label} className="flex flex-col gap-0.5">
            <div className="px-2 pb-1 text-meta font-medium text-fg-muted">{group.label}</div>
            {group.sections.map((section) => {
              const selected = section.id === active;
              return (
                <Link
                  key={section.id}
                  to="/settings/$section"
                  params={{ section: section.id }}
                  {...groupHash(section, query)}
                  tabIndex={0}
                  aria-current={selected ? "page" : undefined}
                  onPointerEnter={() => preloadSettingsSection(section.id)}
                  onFocus={() => preloadSettingsSection(section.id)}
                  className={cn(
                    ITEM,
                    selected ? "bg-fg/6 text-fg" : "text-fg-secondary hover:bg-fg/4 hover:text-fg",
                  )}
                >
                  <Icon
                    icon={section.icon}
                    className={cn(
                      "size-[0.9375rem] shrink-0 transition-colors duration-(--dur-hover)",
                      selected ? "text-fg" : "text-fg-muted group-hover/item:text-fg-secondary",
                    )}
                  />
                  <span className="truncate">{section.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
        {groups.length === 0 && (
          <p className="px-2 text-label text-fg-muted">No settings match “{query.trim()}”.</p>
        )}
      </nav>
    </div>
  );
}

const revealWhenClipped = (nav: HTMLElement, item: HTMLElement) => {
  const box = nav.getBoundingClientRect();
  const rect = item.getBoundingClientRect();
  if (rect.left >= box.left && rect.right <= box.right) return;
  item.scrollIntoView({ block: "nearest", inline: "nearest" });
};

export function SettingsNavCompact({ active }: { readonly active: SectionId }) {
  const leaveSettings = useLeaveSettings();
  const navRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const nav = navRef.current;
    if (nav === null) return;

    const frame = requestAnimationFrame(() => {
      const item = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (item !== null) revealWhenClipped(nav, item);
    });

    return () => cancelAnimationFrame(frame);
  }, [active]);

  return (
    <div className="flex shrink-0 flex-col gap-2 border-b border-line px-2 pt-[max(0.375rem,calc(var(--desktop-mac-titlebar-height)/2-1rem))] pb-2 md:hidden">
      <button
        type="button"
        tabIndex={0}
        onClick={leaveSettings}
        className="ml-(--desktop-mac-left-inset) desktop-no-drag relative z-30 flex h-8 self-start cursor-pointer items-center gap-2 rounded-row px-2 text-left text-[0.9375rem] font-medium tracking-tight text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
      >
        <Icon icon={ArrowLeftIcon} className="size-[1.0625rem] shrink-0" />
        <span>Back to workspace</span>
      </button>
      <nav
        ref={navRef}
        aria-label="Settings"
        className="scrollbar-none relative flex gap-1 overflow-x-auto px-0.5 pb-0.5"
      >
        {ALL_SECTIONS.map((section) => {
          const selected = section.id === active;
          return (
            <Link
              key={section.id}
              to="/settings/$section"
              params={{ section: section.id }}
              tabIndex={0}
              aria-current={selected ? "page" : undefined}
              onPointerEnter={() => preloadSettingsSection(section.id)}
              onFocus={() => preloadSettingsSection(section.id)}
              className={cn(
                ITEM,
                "h-7 shrink-0 gap-1.5 rounded-chip",
                selected
                  ? "bg-fg/7 text-fg"
                  : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary",
              )}
            >
              <span className="relative z-10 inline-flex items-center gap-1.5">
                <Icon icon={section.icon} className="size-[0.9375rem] shrink-0" />
                {section.label}
              </span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
