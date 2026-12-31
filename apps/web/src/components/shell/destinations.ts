export type PrimaryDestination = "home" | "work" | "agents" | "reviews";

const DESTINATION_BY_PATH: Readonly<Record<string, PrimaryDestination>> = {
  "/": "home",
  "/work": "work",
  "/issues": "work",
  "/agents": "agents",
  "/reviews": "reviews",
  "/pulls": "reviews",
};

export const primaryDestinationOf = (pathname: string): PrimaryDestination | null =>
  DESTINATION_BY_PATH[pathname] ?? null;
