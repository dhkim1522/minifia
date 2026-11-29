// 유언·쪽지·귓속말·배지 시트의 공용 배치.
// 평소엔 아래 패널 위, 글을 쓸 때는 키보드 바로 위에 올린다. 패널 높이는 DOM 에서 잰다.
// 패널과 시트가 함께 맞지 않거나 시트 입력 중이면 패널을 가린다.
// 가린 동안은 숨기기 직전에 잰 패널 높이를 기억해 판정한다(가린 패널은 줄어들지 않으므로 같은 값이다).
import { useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { useVisualViewportHeight } from "./useKeyboardLift";

export interface SheetLayer {
  /** 시트 층(.mf-will-layer) 요소에 붙인다 */
  layerRef: RefObject<HTMLDivElement | null>;
  /** 패널을 가려야 하는가(시트만 키보드 위에 붙인다) */
  veiled: boolean;
}

export function useSheetLayer({ open, panelRef, stageTop, keyboard }: { open: boolean; panelRef: RefObject<HTMLElement | null>; stageTop: number; keyboard: boolean }): SheetLayer {
  const layerRef = useRef<HTMLDivElement>(null);
  const vvHeight = useVisualViewportHeight(open);
  const panelHeight = useRef(0);
  const [veiled, setVeiled] = useState(false);
  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!open || layer === null) {
      if (veiled) setVeiled(false);
      return;
    }
    if (!veiled) panelHeight.current = panelRef.current?.offsetHeight ?? 0;
    layer.style.setProperty("--mf-panel-h", `${panelHeight.current}px`);
    const contentHeight = layer.firstElementChild instanceof HTMLElement ? layer.firstElementChild.offsetHeight : 0;
    const hide = keyboard || panelHeight.current + contentHeight + 8 > vvHeight - stageTop;
    if (hide !== veiled) setVeiled(hide);
  });
  return { layerRef, veiled: open && veiled };
}
