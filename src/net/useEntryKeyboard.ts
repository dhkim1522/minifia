import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { useFixedRoomHeight } from "./useFixedRoomHeight";
import { useKeyboardLift } from "./useKeyboardLift";

export function useEntryKeyboard<Panel extends HTMLElement>(inputRef: RefObject<HTMLInputElement | null>, enabled: boolean) {
  const entryRef = useRef<HTMLElement>(null);
  const formPanelRef = useRef<Panel>(null);
  useFixedRoomHeight(entryRef, "--entry-height");
  useKeyboardLift({ inputRef, target: entryRef, enabled });

  useLayoutEffect(() => {
    const entry = entryRef.current;
    const panel = formPanelRef.current;
    if (!entry || !panel) return;
    const measure = () => {
      const gap = entry.clientHeight - panel.offsetTop - panel.offsetHeight;
      const submit = panel.querySelector("button[type=submit]");
      const afterSubmit = submit ? panel.getBoundingClientRect().bottom - submit.getBoundingClientRect().bottom - 8 : 0;
      entry.style.setProperty("--entry-panel-gap", `${Math.max(0, gap - 8)}px`);
      entry.style.setProperty("--entry-after-submit", `${Math.max(0, afterSubmit)}px`);
      entry.style.setProperty("--entry-panel-height", `${panel.offsetHeight}px`);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(entry);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [enabled]);

  return { entryRef, formPanelRef };
}
