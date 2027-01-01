export type PrimaryDestination = "new-thread" | "work" | "agents" | "reviews";

const DESTINATION_BY_PATH: Readonly<Record<string, PrimaryDestination>> = {
  "/": "new-thread",
  "/work": "work",
  "/issues": "work",
  "/agents": "agents",
  "/reviews": "reviews",
  "/pulls": "reviews",
};

export const primaryDestinationOf = (pathname: string): PrimaryDestination | null =>
  DESTINATION_BY_PATH[pathname] ?? null;
