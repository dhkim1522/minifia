import { useSyncExternalStore } from "react";

const listOf = (query: string) => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query) : null);

/** 화면 조건이 지금 맞는지. 창 크기가 바뀌면 따라간다. matchMedia 가 없는 환경은 false 다. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = listOf(query);
      list?.addEventListener?.("change", onChange);
      return () => list?.removeEventListener?.("change", onChange);
    },
    () => listOf(query)?.matches === true,
    () => false,
  );
}
