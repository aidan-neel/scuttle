import type { ReactNode } from "react";
import { ExpandSidebarButton } from "./SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "./WindowControls.tsx";

/** A page's name, after the button that brings a collapsed sidebar back. Sits in a `gap-2` row. */
export function PageTitle({ children }: { readonly children: string }) {
  return (
    <>
      <ExpandSidebarButton
        className="-mr-1"
        contentClassName="pr-1"
        buttonClassName="-mr-0.5 ml-[max(-0.375rem,calc(var(--desktop-mac-canvas-inset)-1rem))]"
      />
      <h1 className="mr-1 shrink-0 whitespace-nowrap text-[0.9375rem] font-medium tracking-[-0.01em] text-fg">
        {children}
      </h1>
    </>
  );
}

/** The title bar of a full-canvas page, which doubles as the window's drag area on desktop. */
export function PageHeader({
  title,
  lead = <div className="flex-1" />,
  children,
}: {
  readonly title: string;
  /** Fills the row between the title and the actions. */
  readonly lead?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <header
      onDoubleClick={handleDesktopDragDoubleClick}
      className="desktop-drag flex h-12 shrink-0 items-center gap-2 pr-3 pl-4 md:pr-[calc(0.75rem+var(--desktop-controls-inset))]"
    >
      <PageTitle>{title}</PageTitle>
      {lead}
      {children}
    </header>
  );
}
