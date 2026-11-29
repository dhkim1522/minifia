import { useLayoutEffect } from "react";
import type { RefObject } from "react";
import { isTextEntry } from "./useKeyboardLift";
import { KB_OPEN_MIN_LIFT } from "../game/chatUi";

interface LayoutViewport {
  width: number;
  height: number;
  owners: number;
  expiresAt: number;
}

// 키보드가 레이아웃 뷰포트까지 줄이는 동안 새 화면이나 시트는 직전 화면의 기준 높이를 이어받는다.
const HANDOFF_MS = 1500;
let sharedViewport: LayoutViewport | undefined;

function occludedViewport(): LayoutViewport | undefined {
  const viewport = sharedViewport;
  if (!viewport) return;
  if (viewport.width !== window.innerWidth || viewport.height - window.innerHeight <= 1
      || (viewport.owners === 0 && performance.now() > viewport.expiresAt)) {
    sharedViewport = undefined;
    return;
  }
  return viewport;
}

/**
 * CSS가 정한 화면 높이를 픽셀로 고정한다. 글을 쓸 때는 캔버스와 주변 UI의 크기를 보존하고,
 * 입력 초점이 먼저 풀려도 실제 뷰포트가 복구될 때까지 키보드 높이로 다시 재지 않는다.
 */
export function useFixedRoomHeight(ref: RefObject<HTMLElement | null>, cssVariable = "--mf-room-h", enabled = true): void {
  useLayoutEffect(() => {
    if (!enabled) return;
    const el = ref.current;
    if (el === null) return;
    let raf = 0;
    let width = window.innerWidth;
    let viewportHeight = window.innerHeight;
    let editing = isTextEntry(document.activeElement);
    let keyboardViewport: LayoutViewport | undefined;
    const releaseViewport = (): void => {
      if (!keyboardViewport) return;
      keyboardViewport.owners--;
      keyboardViewport.expiresAt = performance.now() + HANDOFF_MS;
      keyboardViewport = undefined;
    };
    const holdViewport = (viewport: LayoutViewport): void => {
      viewport.owners++;
      keyboardViewport = viewport;
    };
    const detectKeyboard = (): void => {
      if (keyboardViewport || !editing || width !== window.innerWidth || viewportHeight - window.innerHeight <= KB_OPEN_MIN_LIFT) return;
      const viewport = occludedViewport() ?? { width, height: viewportHeight, owners: 0, expiresAt: 0 };
      sharedViewport = viewport;
      holdViewport(viewport);
    };
    const measure = (retained?: LayoutViewport): void => {
      el.style.removeProperty(cssVariable);
      const measured = el.offsetHeight;
      if (measured > 0) {
        // 화면별 안전 영역은 CSS 측정값에 이미 포함된다. 내용이 더 큰 화면은 자기 높이를 유지한다.
        const inset = Math.max(0, window.innerHeight - measured);
        const height = retained ? Math.max(measured, retained.height - inset) : measured;
        el.style.setProperty(cssVariable, `${height}px`);
      }
      width = window.innerWidth;
      viewportHeight = retained?.height ?? window.innerHeight;
    };
    const onChange = (): void => {
      detectKeyboard();
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const focused = isTextEntry(document.activeElement);
        const sameWidth = width === window.innerWidth;
        if (sameWidth && keyboardViewport && keyboardViewport.height - window.innerHeight > 1) return;
        if (keyboardViewport === sharedViewport) sharedViewport = undefined;
        releaseViewport();
        if (sameWidth && focused) return;
        editing = focused;
        measure();
      });
    };
    const onFocus = (event: FocusEvent): void => {
      if (isTextEntry(event.target)) editing = true;
    };
    const retained = occludedViewport();
    if (retained) holdViewport(retained);
    measure(retained);
    document.addEventListener("focus", onFocus, true);
    document.addEventListener("blur", onChange, true);
    window.addEventListener("resize", onChange);
    window.addEventListener("orientationchange", onChange);
    return () => {
      detectKeyboard();
      releaseViewport();
      document.removeEventListener("focus", onFocus, true);
      document.removeEventListener("blur", onChange, true);
      window.removeEventListener("resize", onChange);
      window.removeEventListener("orientationchange", onChange);
      if (raf) cancelAnimationFrame(raf);
      el.style.removeProperty(cssVariable);
    };
  }, [cssVariable, enabled, ref]);
}
