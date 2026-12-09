import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";

const PACK_EXTENSIONS = [".keep", ".promisor", ".rev", ".idx", ".pack"];

const errorCode = (err: unknown): unknown =>
  err instanceof Error && "code" in err ? err.code : undefined;

const exists = (path: string) =>
  NodeFS.access(path).then(
    () => true,
    () => false,
  );

const linkOrMove = async (from: string, to: string) => {
  try {
    await NodeFS.link(from, to);
  } catch (err) {
    if (errorCode(err) === "EEXIST") return;
    if (!(await exists(to))) await NodeFS.rename(from, to);
  }
};

const publishLooseObjects = async (src: string, dst: string, names: ReadonlyArray<string>) => {
  for (const name of names) {
    if (/^(?:[0-9a-f]{38}|[0-9a-f]{62})$/.test(name)) {
      await linkOrMove(NodePath.join(src, name), NodePath.join(dst, name));
    }
  }
};

const publishPacks = async (src: string, dst: string, names: ReadonlyArray<string>) => {
  const present = new Set(names);
  for (const name of names) {
    const base = /^pack-(?:[0-9a-f]{40}|[0-9a-f]{64})\.pack$/.test(name) ? name.slice(0, -5) : null;
    if (!base || !present.has(`${base}.idx`)) continue;
    for (const ext of PACK_EXTENSIONS) {
      const file = `${base}${ext}`;
      if (present.has(file)) await linkOrMove(NodePath.join(src, file), NodePath.join(dst, file));
    }
  }
};

export const publishObjectDirectory = async (privateDir: string, sharedDir: string) => {
  for (const dir of await NodeFS.readdir(privateDir)) {
    if (dir !== "pack" && !/^[0-9a-f]{2}$/.test(dir)) continue;
    const src = NodePath.join(privateDir, dir);
    const dst = NodePath.join(sharedDir, dir);
    await NodeFS.mkdir(dst, { recursive: true });
    const names = await NodeFS.readdir(src);
    if (dir === "pack") await publishPacks(src, dst, names);
    else await publishLooseObjects(src, dst, names);
  }
};
