import { Icon } from "@/components/ui/Icon.tsx";
import type { SearchPage } from "./searchPages.ts";
import { ResultGroup, ResultRow } from "./SearchResultRow.tsx";

interface RowState {
  readonly id: string;
  readonly active: boolean;
  readonly onHover: () => void;
}

interface SearchPageGroupProps {
  readonly pages: ReadonlyArray<SearchPage>;
  readonly offset: number;
  readonly rowProps: (index: number) => RowState;
  readonly onChoose: (page: SearchPage) => void;
}

export function SearchPageRows({ pages, offset, rowProps, onChoose }: SearchPageGroupProps) {
  if (pages.length === 0) return null;

  return (
    <ResultGroup label="Go to" spaced={offset > 0}>
      {pages.map((page, index) => (
        <ResultRow key={page.id} {...rowProps(offset + index)} onChoose={() => onChoose(page)}>
          <Icon icon={page.icon} className="size-4 shrink-0 text-fg-muted" />
          <span className="min-w-0 flex-1 truncate text-body font-medium text-fg">
            {page.label}
          </span>
        </ResultRow>
      ))}
    </ResultGroup>
  );
}

export function SearchToolGrid({ pages, offset, rowProps, onChoose }: SearchPageGroupProps) {
  if (pages.length === 0) return null;

  return (
    <ResultGroup label="Tools" spaced={offset > 0}>
      <div className="grid grid-cols-3 gap-0.5">
        {pages.map((page, index) => (
          <ResultRow key={page.id} {...rowProps(offset + index)} onChoose={() => onChoose(page)}>
            <Icon icon={page.icon} className="size-4 shrink-0 text-fg-muted" />
            <span className="min-w-0 flex-1 truncate text-body text-fg">{page.label}</span>
          </ResultRow>
        ))}
      </div>
    </ResultGroup>
  );
}
