import { Plus as PlusIcon } from "@mynaui/icons-react";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "./Button.tsx";
import { EmptyMascot, type EmptyMascotKind } from "./EmptyMascot.tsx";
import { Icon } from "./Icon.tsx";

/** What a top-level page shows before it holds anything. Fills and centers in a flex parent. */
export function EmptyState({
  mascot,
  title,
  children,
}: {
  readonly mascot: EmptyMascotKind;
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto">
      <div className="m-auto flex flex-col items-center px-6 pt-4 pb-12 text-center">
        <EmptyMascot kind={mascot} />
        <h2 className="mt-4 text-[1.25rem] leading-7 font-medium tracking-[-0.014em] text-balance text-fg">
          {title}
        </h2>
        {children !== undefined && (
          <div className="mt-5 flex flex-col items-center gap-3">{children}</div>
        )}
      </div>
    </div>
  );
}

export function EmptyStateAction({
  children,
  ...props
}: Pick<ComponentProps<typeof Button>, "onClick" | "disabled"> & { readonly children: string }) {
  return (
    <Button type="button" variant="primary" size="lg" className="rounded-full pr-4 pl-3" {...props}>
      <Icon icon={PlusIcon} />
      {children}
    </Button>
  );
}
