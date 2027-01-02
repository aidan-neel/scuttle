interface Crumb {
  readonly label: string;
  readonly path: string;
}

export const isPathQuery = (query: string) => /^(?:[/~]|[A-Za-z]:[\\/])/.test(query);

export const basename = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

export function crumbsFor(path: string, home: string | null): ReadonlyArray<Crumb> {
  const drive = /^[A-Za-z]:[\\/]/.exec(path)?.[0];
  const separator = drive?.at(-1) ?? "/";
  const atHome = home !== null && (path === home || path.startsWith(home + separator));
  const root = atHome
    ? { label: "Home", path: home }
    : { label: drive ?? "Computer", path: drive ?? "/" };
  const crumbs = [root];
  let acc = root.path;
  for (const segment of path.slice(root.path.length).split(separator).filter(Boolean)) {
    acc += (acc.endsWith(separator) ? "" : separator) + segment;
    crumbs.push({ label: segment, path: acc });
  }
  return crumbs;
}
