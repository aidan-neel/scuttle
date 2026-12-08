import * as NodePath from "node:path";
import type { Plugin, Rolldown } from "vite";

const WOFF_FALLBACK =
  /,\s*url\(\s*(["']?)([^"')]+\.woff)\1\s*\)(?:\s*format\(\s*(["'])woff\3\s*\))?/g;

const textOf = (output: Rolldown.OutputAsset | Rolldown.OutputChunk): string => {
  if (output.type === "chunk") return output.code;

  return typeof output.source === "string" ? output.source : "";
};

export const stripLegacyWoffPlugin = (): Plugin => ({
  name: "scuttle-strip-legacy-woff",
  apply: "build",
  enforce: "post",
  generateBundle(_options, bundle) {
    const outputs = Object.values(bundle);
    const assets = outputs.filter((output) => output.type === "asset");
    const woff2Sources = new Set(
      assets
        .filter((asset) => asset.fileName.endsWith(".woff2"))
        .flatMap((asset) => asset.originalFileNames),
    );
    const paired = assets.filter(
      (asset) =>
        asset.fileName.endsWith(".woff") &&
        asset.originalFileNames.some((source) => woff2Sources.has(`${source}2`)),
    );
    const pairedNames = new Set(paired.map((asset) => NodePath.posix.basename(asset.fileName)));

    for (const asset of assets) {
      if (!asset.fileName.endsWith(".css")) continue;
      asset.source = textOf(asset).replace(WOFF_FALLBACK, (clause, _quote, url: string) =>
        pairedNames.has(NodePath.posix.basename(url)) ? "" : clause,
      );
    }

    // A reference the rewrite did not remove would 404, so that file has to ship.
    const remaining = outputs.map(textOf).join("\n");
    for (const asset of paired) {
      if (remaining.includes(NodePath.posix.basename(asset.fileName))) continue;
      delete bundle[asset.fileName];
    }
  },
});
