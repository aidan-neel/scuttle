import { createStoredIdList } from "./storedIdList.ts";

const favorites = createStoredIdList("scuttle.favoriteModels.v1", "scuttle:favorites-changed");

export const modelFavoriteKey = (providerId: string, slug: string): string =>
  `${providerId}::${slug}`;

export const readFavoriteModels = (): ReadonlyArray<string> => favorites.read().list;

export const writeFavoriteModels = favorites.write;

export function useFavoriteModels() {
  const { list, set } = favorites.useIds();

  return {
    favorites: list,
    favoriteSet: set,
    isFavorite: (key: string) => set.has(key),
    toggle: favorites.toggle,
  };
}
