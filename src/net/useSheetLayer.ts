import { useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

export interface SheetLayer {
  /** 시트 층(.mf-will-layer) 요소에 붙인다 */
  layerRef: RefObject<HTMLDivElement | null>;
  /** 패널을 가려야 하는가(시트만 키보드 위에 붙인다) */
  veiled: boolean;
}

export function useSheetLayer({ kind, panelRef, stageTop, keyboard }: { kind: string | null; panelRef: RefObject<HTMLElement | null>; stageTop: number; keyboard: boolean }): SheetLayer {
  const layerRef = useRef<HTMLDivElement>(null);
  const [veiledAtRest, setVeiledAtRest] = useState(false);
  useLayoutEffect(() => {
    const layer = layerRef.current;
    const room = layer?.parentElement;
    const content = layer?.firstElementChild;
    if (kind === null || !layer || !room || !(content instanceof HTMLElement)) {
      setVeiledAtRest(false);
      return;
    }
    const panel = panelRef.current;
    const measure = () => {
      const panelHeight = panel?.offsetHeight ?? 0;
      const contentHeight = content.offsetHeight;
      const hide = panelHeight + contentHeight + 8 > (room.clientHeight || window.innerHeight) - stageTop;
      // 키보드와 독립적인 기준 위치다. 패널 가시성은 위치 식을 바꾸지 않는다.
      layer.style.setProperty("--mf-sheet-panel-h", `${hide ? 0 : panelHeight}px`);
      layer.style.setProperty("--mf-sheet-h", `${contentHeight}px`);
      setVeiledAtRest(hide);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(room);
    observer.observe(content);
    if (panel) observer.observe(panel);
    return () => observer.disconnect();
  }, [kind, panelRef, stageTop]);

  useLayoutEffect(() => {
    if (!keyboard && layerRef.current) layerRef.current.scrollTop = 0;
  }, [keyboard]);

  return { layerRef, veiled: kind !== null && (veiledAtRest || keyboard) };
}
