import { useEffect } from "react";
import { warmFolderListing, warmHomeListing } from "./useFolderListings.ts";

type ListDirectory = Parameters<typeof warmHomeListing>[0];

/**
 * Warms the home and project listings after the first paint, or as soon as the visitor
 * interacts with the page, so directory I/O never competes with startup.
 */
export function useWarmListings(listDirectory: ListDirectory, filesRoot: string | undefined): void {
  useEffect(() => {
    let cancelled = false;
    let warmed = false;
    let idle: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let frame = 0;

    const cleanup = () => {
      cancelAnimationFrame(frame);
      if (idle !== null) window.cancelIdleCallback(idle);
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener("pointerdown", warm);
      window.removeEventListener("keydown", warm);
    };

    const warm = () => {
      if (cancelled || warmed) return;
      warmed = true;
      cleanup();
      warmHomeListing(listDirectory);
      if (filesRoot !== undefined) warmFolderListing(listDirectory, filesRoot);
    };

    frame = requestAnimationFrame(() => {
      if (cancelled) return;
      if (typeof window.requestIdleCallback === "function") {
        idle = window.requestIdleCallback(warm, { timeout: 5_000 });
      } else {
        timer = setTimeout(warm, 3_000);
      }
    });
    window.addEventListener("pointerdown", warm, { passive: true });
    window.addEventListener("keydown", warm);

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [listDirectory, filesRoot]);
}
