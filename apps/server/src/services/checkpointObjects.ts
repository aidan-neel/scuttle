import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const PACK_EXTENSIONS = [".keep", ".promisor", ".rev", ".idx", ".pack"];

const linkOrMove = (from: string, to: string) => {
  try {
    NodeFS.linkSync(from, to);
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "EEXIST") return;
    if (!NodeFS.existsSync(to)) NodeFS.renameSync(from, to);
  }
};

const publishLooseObjects = (src: string, dst: string, names: ReadonlyArray<string>) => {
  for (const name of names) {
    if (/^(?:[0-9a-f]{38}|[0-9a-f]{62})$/.test(name)) {
      linkOrMove(NodePath.join(src, name), NodePath.join(dst, name));
    }
  }
};

const publishPacks = (src: string, dst: string, names: ReadonlyArray<string>) => {
  const present = new Set(names);
  for (const name of names) {
    const base = /^pack-(?:[0-9a-f]{40}|[0-9a-f]{64})\.pack$/.test(name) ? name.slice(0, -5) : null;
    if (!base || !present.has(`${base}.idx`)) continue;
    for (const ext of PACK_EXTENSIONS) {
      const file = `${base}${ext}`;
      if (present.has(file)) linkOrMove(NodePath.join(src, file), NodePath.join(dst, file));
    }
  }
};

export const publishObjectDirectory = (privateDir: string, sharedDir: string) => {
  for (const dir of NodeFS.readdirSync(privateDir)) {
    if (dir !== "pack" && !/^[0-9a-f]{2}$/.test(dir)) continue;
    const src = NodePath.join(privateDir, dir);
    const dst = NodePath.join(sharedDir, dir);
    NodeFS.mkdirSync(dst, { recursive: true });
    const names = NodeFS.readdirSync(src);
    if (dir === "pack") publishPacks(src, dst, names);
    else publishLooseObjects(src, dst, names);
  }
};
