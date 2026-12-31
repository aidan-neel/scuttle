import { Link } from "@tanstack/react-router";

const SURFACES = [
  { id: "reviews", to: "/reviews", label: "Reviews" },
  { id: "pulls", to: "/pulls", label: "Pull requests" },
] as const;

const TITLE = "shrink-0 whitespace-nowrap text-[0.9375rem] font-medium tracking-[-0.01em]";

/** The page title of Reviews, which holds reviews and pull requests under their own addresses. */
export function ReviewSurfaceTabs({
  current,
}: {
  readonly current: (typeof SURFACES)[number]["id"];
}) {
  return (
    <div className="desktop-no-drag mr-4 flex shrink-0 items-center gap-3">
      {SURFACES.map((surface) =>
        surface.id === current ? (
          <h1 key={surface.id} className={`${TITLE} text-fg`}>
            {surface.label}
          </h1>
        ) : (
          <Link
            key={surface.id}
            to={surface.to}
            tabIndex={0}
            className={`${TITLE} rounded-[0.25rem] text-fg-muted outline-none transition-colors duration-(--dur-hover) ease-hover hover:text-fg-secondary focus-visible:shadow-focus`}
          >
            {surface.label}
          </Link>
        ),
      )}
    </div>
  );
}
