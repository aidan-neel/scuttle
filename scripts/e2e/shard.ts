export interface Shard {
  readonly index: number;
  readonly total: number;
}

const SHARD_PATTERN = /^(\d+)\/(\d+)$/;

export const parseShard = (raw: string): Shard => {
  const match = SHARD_PATTERN.exec(raw.trim());
  if (match === null) {
    throw new Error(`Invalid --shard "${raw}": expected <index>/<total>, for example 2/6.`);
  }

  const index = Number(match[1]);
  const total = Number(match[2]);
  if (total < 1 || index < 1 || index > total) {
    throw new Error(`Invalid --shard "${raw}": index must be between 1 and total (1 <= i <= N).`);
  }

  return { index, total };
};

export const selectShard = <T>(items: readonly T[], shard: Shard): T[] =>
  items.filter((_, idx) => idx % shard.total === shard.index - 1);
