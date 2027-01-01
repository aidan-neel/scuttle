import type { DriveEntry } from "@scuttle/contracts";

const PAGE_PATH = /^(?:pages|reports)\/.+\.(?:md|markdown|html?)$/i;

export const isPage = ({ kind, path }: DriveEntry) => kind === "file" && PAGE_PATH.test(path);

export const isHtml = (path: string) => /\.html?$/i.test(path);

export const pageTitle = (path: string) => {
  const name = path
    .slice(path.lastIndexOf("/") + 1)
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .trim();
  return name === "" ? path : name.charAt(0).toUpperCase() + name.slice(1);
};
