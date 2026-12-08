/**
 * The frozen 10-task slice of `ScaleAI/SWE-bench_Pro` (config `hard`, split `test`): 3 Python, 3 Go,
 * 3 JavaScript and 1 TypeScript task over 10 different repositories. Problem statements, patches and
 * test lists stay out of the repository; `sweBenchPro.ts --build-slice` fetches them into the bench
 * root and checks each one against ScaleAI's checksummed v2 task tree.
 */
export const SWE_BENCH_PRO_SLICE = [
  "instance_ansible__ansible-d62496fe416623e88b90139dc7917080cb04ce70-v0f01c69f1e2528b935359cfe578530722bca2c59",
  "instance_internetarchive__openlibrary-53d376b148897466bb86d5accb51912bbbe9a8ed-v08d8e8889ec945ab821fb156c04c7d2e2810debb",
  "instance_qutebrowser__qutebrowser-e70f5b03187bdd40e8bf70f5f3ead840f52d1f42-v02ad04386d5238fe2d1a1be450df257370de4b6a",
  "instance_flipt-io__flipt-524f277313606f8cd29b299617d6565c01642e15",
  "instance_navidrome__navidrome-874b17b8f614056df0ef021b5d4f977341084185",
  "instance_future-architect__vuls-5af1a227339e46c7abf3f2815e4c636a0c01098e",
  "instance_NodeBB__NodeBB-8168c6c40707478f71b8af60300830fe554c778c-vf2cf3cbd463b7ad942381f1c6d077626485a1e9e",
  "instance_element-hq__element-web-ecfd1736e5dd9808e87911fc264e6c816653e1a9-vnan",
  "instance_protonmail__webclients-c5a2089ca2bfe9aa1d85a664b8ad87ef843a1c9c",
  "instance_tutao__tutanota-f373ac3808deefce8183dad8d16729839cc330c1-v2939aa9f4356f0dc9f523ee5ce19d09e08ab979b",
] as const;

export type SliceId = (typeof SWE_BENCH_PRO_SLICE)[number];

export const isSliceId = (value: string): value is SliceId =>
  SWE_BENCH_PRO_SLICE.some((id) => id === value);

/** `instance_flipt-io__flipt-524f2773…` → `flipt-524f2773`, for logs, file names and tables. */
export const shortId = (id: string): string => {
  const match = /^instance_[^_]+__([^-]+(?:-[a-z]+)*)-([0-9a-f]{8})/.exec(id);
  return match ? `${match[1]}-${match[2]}` : id;
};

/** Resolves `--only` entries given as full ids or short ids, in slice order. */
export const resolveSliceIds = (raw: string | undefined): ReadonlyArray<SliceId> => {
  if (raw === undefined || raw.trim() === "") return [...SWE_BENCH_PRO_SLICE];
  const wanted = raw.split(",").map((s) => s.trim());
  const unknown = wanted.filter(
    (w) => !SWE_BENCH_PRO_SLICE.some((id) => id === w || shortId(id) === w),
  );
  if (unknown.length > 0)
    throw new Error(
      `Unknown slice task(s) ${unknown.join(", ")}. Choose from: ${SWE_BENCH_PRO_SLICE.map(shortId).join(", ")}.`,
    );
  return SWE_BENCH_PRO_SLICE.filter((id) => wanted.includes(id) || wanted.includes(shortId(id)));
};
