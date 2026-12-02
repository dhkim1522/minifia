// 맵 화면 틀(대기실 Lobby·게임 맵 GameMap)이 함께 쓰는 측정·키보드 훅 (06-15 측정, 07-19 키보드 규칙, 08-13 에서 Lobby 에서 옮겨 옴).
// 하는 일 둘:
// 1. 키보드에 가리는 만큼 입력 면을 올린다. 방 틀(.mf-room)의 CSS 변수는 헤더와 글 입력 시트에도 공유한다.
// 2. 스테이지 사각형은 헤더와 패널의 레이아웃 치수로 잰다. 입력 면의 이동은 카메라 계산에 영향을 주지 않는다.
//    14-01: 위 끝은 헤더 아랫변과 자막 띠 면([data-host-band] .mv-host__band) 아랫변 중 큰 쪽이다.
//    16-08: 아래 패널이 없는 장면(panelless)은 아래 끝이 0(화면 아래)이다.
//    재서 넘기는 값이라 패널 높이가 바뀌어도 따라간다. 헤더를 아직 재지 못했으면 WorldStage 기본값을 쓴다.
//    늘어난 기록 칸(0083-4)의 식 재료: 루트에 --mf-room-h(루트 높이)와 --mf-panel-rest(패널 높이 − 패널 안 [data-chat-log] 높이, 기록 칸이 커져도 변하지 않는 값)를 값이 바뀔 때만 쓴다.
//    지목(09.1-08, UI-SPEC A-1): turnActive 이면 루트 안의 `[data-turn-block]`(차례 알약, GameMap 이 ref 를 넘기지 않고 이 훅이 루트에서 찾는다)의 막대 아랫변을 함께 재서
//    위 끝을 mapStageTop(알약·막대 아랫변 + 4)으로 내린다. 막대가 없을 때(모이는 중·끝 알림)는 마지막으로 잰 값, 없으면 기본값(160 · 압축 124). 작은 폰이면 압축형(turnCompact)을 알려 준다.
import { useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { mapStageTop, TURN_BOTTOM_COMPACT, TURN_BOTTOM_DEFAULT, turnCompact } from "../game/pickTurn";
import type { TurnTagLayout } from "../world/tagOrder";
import { useKeyboardLift } from "./useKeyboardLift";

export interface MapInsets {
  /** 화면 루트(`<main>`)에 붙인다. 방 틀(.mf-room)을 찾는 출발점 */
  rootRef: RefObject<HTMLElement | null>;
  /** 헤더 블록에 붙인다 */
  headerRef: RefObject<HTMLElement | null>;
  /** 아래 패널에 붙인다 */
  panelRef: RefObject<HTMLElement | null>;
  /** 채팅 입력칸에 붙인다 */
  inputRef: RefObject<HTMLInputElement | null>;
  /** 키보드가 글 입력칸이 있는 화면을 가리는 동안 */
  kbOpen: boolean;
  /** 키보드 초점이 채팅 입력칸이 아니라 유언·쪽지 시트의 textarea 에 있다(09-17) */
  kbInSheet: boolean;
  /** 지목 알약을 압축형으로 그릴 폰인가(UI-SPEC A-1). 지목이 아니거나 아직 못 쟀으면 false */
  turnCompact: boolean;
  /** WorldStage 로 넘길 스테이지 사각형. 측정 전(또는 레이아웃이 없는 환경)에는 undefined */
  stageInsets: { top: number; readonly bottom: number } | undefined;
}

/** 방 틀의 자막 띠 면(HostBand 의 [data-host-band] 안 띠). 띠 본체만 — 아래 독(소리 단추)은 스테이지 안전선에 넣지 않는다 */
const HOST_BAND_FACE = "[data-host-band] .mv-host__band";

/** 띠 면 아랫변(루트 위 끝 기준). 가상 뷰포트 이동(--mf-vv-top)은 뺀다 — 키보드가 열려도 스테이지 위쪽이 흔들리지 않게. 띠가 없거나 측정이 0 이면 0 */
function hostBandBottom(room: HTMLElement | null, root: HTMLElement | null): number {
  if (room === null || root === null) return 0;
  const band = room.querySelector<HTMLElement>(HOST_BAND_FACE);
  if (band === null) return 0;
  const vv = Number.parseFloat(getComputedStyle(room).getPropertyValue("--mf-vv-top")) || 0;
  const bottom = band.getBoundingClientRect().bottom - root.getBoundingClientRect().top - vv;
  return bottom > 0 ? bottom : 0;
}

/** CSS 변수(px)를 값이 바뀔 때만 쓴다. null 이면 지운다(패널·기록 칸이 없는 단계) */
function writeVar(el: HTMLElement | null, name: string, px: number | null): void {
  if (el === null) return;
  const next = px === null ? "" : `${px}px`;
  if (el.style.getPropertyValue(name) === next) return;
  if (next === "") el.style.removeProperty(name);
  else el.style.setProperty(name, next);
}

/**
 * turnActive: 지금 지목 또는 결선 단계이고 알약 부품(`[data-turn-block]`)이 그려진다(blockModeOf !== null)
 * panelless: 아래 패널이 없는 장면(16-08)이다. 패널 없이도 위 끝은 지금처럼 재고 아래 끝은 0 으로 알린다. 재는 효과가 패널 요소를 시작 때 한 번 쥐므로
 *   단계가 바뀌어 패널이 생기거나 사라지면 이 값이 바뀌어 다시 쥔다(안 그러면 떼어진 옛 패널을 재다가 위·아래 안전선이 옛 값에 멈춘다, 16-07).
 * active: 게임 헤더와 아래 조작을 마운트했을 때만 측정한다. 라이어게임 입력은 자체 키보드 높이를 읽는다.
 */
export function useMapInsets(turnActive = false, panelless = false, active = true): MapInsets {
  const rootRef = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    roomRef.current = rootRef.current?.closest<HTMLElement>(".mf-room") ?? rootRef.current;
  }, []);
  const { open: kbOpen, inSheet: kbInSheet } = useKeyboardLift({ inputRef, target: roomRef, enabled: active });

  const [insets, setInsets] = useState<{ top: number; bottom: number } | undefined>(undefined);
  // 압축형 판정은 8페이즈 기준 높이(창 높이 − 패널 − 62)라서 알약 위치와 순환하지 않는다. 패널·창이 바뀌면 다시 정한다.
  const [panelH, setPanelH] = useState(0);
  const [viewH, setViewH] = useState(() => (typeof window === "undefined" ? 0 : window.innerHeight));
  const compact = turnActive && panelH > 0 && turnCompact(viewH, panelH);
  // 마지막으로 잰 막대 아랫변(압축 여부별). 막대가 없는 단계(모이는 중·끝 알림)에도 스테이지가 움직이지 않게 한다.
  const lastBar = useRef<{ compact: boolean; bottom: number } | null>(null);
  useLayoutEffect(() => {
    if (!active) return;
    const header = headerRef.current;
    const panel = panelRef.current;
    if (header === null || (panel === null && !panelless)) return;
    const measure = (): void => {
      let headerBottom = header.offsetTop + header.offsetHeight;
      const bottom = panelless || panel === null ? 0 : panel.offsetHeight;
      if (headerBottom <= 0) return;
      // 14-01: 자막 띠가 헤더 아래에 얹히므로 위쪽 안전선은 헤더와 띠 면 아랫변 중 큰 쪽이다(띠가 1→2줄이 되면 따라 내려간다). 띠가 없으면 그대로.
      const hostBottom = hostBandBottom(roomRef.current, rootRef.current);
      if (hostBottom > headerBottom) headerBottom = hostBottom;
      const roomH = rootRef.current?.clientHeight ?? 0;
      writeVar(rootRef.current, "--mf-room-h", roomH > 0 ? roomH : null);
      const logH = panelless || panel === null ? 0 : (panel.querySelector<HTMLElement>("[data-chat-log]")?.offsetHeight ?? 0);
      writeVar(rootRef.current, "--mf-panel-rest", logH > 0 ? bottom - logH : null);
      let top = headerBottom;
      if (turnActive) {
        const block = rootRef.current?.querySelector<HTMLElement>("[data-turn-block]") ?? null;
        const bar = block?.querySelector<HTMLElement>(".mf-turn__bar") ?? null;
        if (block !== null && bar !== null) {
          const barBottom = block.offsetTop + bar.offsetTop + bar.offsetHeight;
          if (barBottom > 0) lastBar.current = { compact, bottom: barBottom };
        }
        const measured = lastBar.current !== null && lastBar.current.compact === compact ? lastBar.current.bottom : null;
        top = mapStageTop(headerBottom, measured ?? (compact ? TURN_BOTTOM_COMPACT : TURN_BOTTOM_DEFAULT));
      }
      setPanelH(bottom);
      setViewH(roomH || window.innerHeight);
      setInsets((prev) => (prev !== undefined && prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
    };
    measure();
    window.addEventListener("resize", measure);
    if (typeof ResizeObserver === "undefined") return () => window.removeEventListener("resize", measure);
    const ro = new ResizeObserver(measure);
    ro.observe(header);
    if (panel !== null && !panelless) ro.observe(panel);
    const block = turnActive ? (rootRef.current?.querySelector<HTMLElement>("[data-turn-block]") ?? null) : null;
    if (block !== null) ro.observe(block);
    const hostBand = roomRef.current?.querySelector<HTMLElement>(HOST_BAND_FACE) ?? null;
    if (hostBand !== null) ro.observe(hostBand);
    return () => {
      window.removeEventListener("resize", measure);
      ro.disconnect();
    };
  }, [turnActive, compact, panelless, active]);

  return { rootRef, headerRef, panelRef, inputRef, kbOpen, kbInSheet, turnCompact: compact, stageInsets: insets };
}

/** Cache only the visible turn UI in world coordinates, separate from the camera's full-width inset. */
export function useTurnTagLayout(
  rootRef: RefObject<HTMLElement | null>, active: boolean, turnKey: string | null, line: string | null, compact: boolean,
): RefObject<TurnTagLayout | undefined> {
  const layout = useRef<TurnTagLayout | undefined>(undefined);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!active || root === null) return;
    const header = root.querySelector<HTMLElement>(".mf-game__header");
    const rail = header?.querySelector<HTMLElement>(".mf-game-phase-header") ?? null;
    const block = root.querySelector<HTMLElement>("[data-turn-block]");
    const items = Array.from(block?.querySelectorAll<HTMLElement>(".mf-turn__pill, .mf-turn__bar, .mf-turn__line") ?? []);
    const measure = (): void => {
      const { left, top } = root.getBoundingClientRect();
      const blockTop = block?.getBoundingClientRect().top ?? 0;
      const obstacles = items.flatMap(item => {
        if (item.offsetWidth === 0 || item.offsetHeight === 0 ||
          (item.classList.contains("mf-turn__line") && !item.classList.contains("is-on") && getComputedStyle(item).opacity === "0")) return [];
        const bounds = item.getBoundingClientRect();
        // Use the resting pill position even during its small entrance animation.
        const y = blockTop + item.offsetTop - top;
        return [{ left: bounds.left - left, right: bounds.right - left, top: y, bottom: y + bounds.height }];
      });
      if (rail !== null) {
        const bounds = rail.getBoundingClientRect();
        obstacles.push({ left: bounds.left - left, right: bounds.right - left, top: bounds.top - top, bottom: bounds.bottom - top });
      }
      layout.current = { screenTop: Math.max(0, (header?.getBoundingClientRect().top ?? top) - top), obstacles };
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(root);
    if (header !== null) observer?.observe(header);
    if (rail !== null) observer?.observe(rail);
    items.forEach(item => observer?.observe(item));
    block?.addEventListener("transitionend", measure);
    window.visualViewport?.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("scroll", measure);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      block?.removeEventListener("transitionend", measure);
      window.visualViewport?.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      layout.current = undefined;
    };
  }, [rootRef, active, turnKey, line, compact]);
  return layout;
}
