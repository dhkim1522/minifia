import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { KB_OPEN_MIN_LIFT } from "../game/chatUi";

/** 유언·쪽지·한마디 시트의 글 입력칸도 채팅과 같은 키보드 위치를 쓴다. */
const SHEET_LAYER = ".mf-will-layer";
const inSheetLayer = (t: EventTarget | null): boolean =>
  (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) && t.closest(SHEET_LAYER) !== null;

const TEXT_INPUT_TYPES = new Set(["text", "search", "url", "tel", "email", "password", "number"]);

export function isTextEntry(el: EventTarget | null): boolean {
  if (el instanceof HTMLTextAreaElement) return !el.disabled && !el.readOnly;
  if (el instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(el.type) && !el.disabled && !el.readOnly;
  return el instanceof HTMLElement && el.isContentEditable;
}

/** 포커스·블러 뒤에 값을 한 번씩 더 읽는 시각(WebKit 은 이벤트 직후 값이 틀리고 지연 뒤 맞는 경우가 있다) */
const REREAD_MS = [100, 300, 1000] as const;

export function useKeyboardLift(opts: {
  inputRef: RefObject<HTMLInputElement | null>;
  target: RefObject<HTMLElement | null>;
  enabled?: boolean;
}): { open: boolean; lift: () => number; /** 키보드 초점이 입력칸이 아니라 시트 층의 textarea 에 있다 */ inSheet: boolean } {
  const { inputRef, target, enabled = true } = opts;
  const [open, setOpen] = useState(false);
  const liftRef = useRef(0);
  const openRef = useRef(false);
  const [inSheet, setInSheet] = useState(false);
  const inSheetRef = useRef(false);
  const lift = useRef(() => liftRef.current).current;

  useEffect(() => {
    if (!enabled) return;
    const targetEl = target.current;
    const isInput = (el: EventTarget | null) => isTextEntry(el) && (el === inputRef.current || inSheetLayer(el));
    let tracked = isInput(document.activeElement);
    let raf = 0;
    let restoreFrame = 0;
    let timers: ReturnType<typeof setTimeout>[] = [];
    let raisedChat: HTMLElement | null = null;
    let chatShift = 0;

    const clearChat = () => {
      raisedChat?.removeAttribute("data-keyboard-raised");
      raisedChat?.removeAttribute("data-keyboard-clipped");
      raisedChat?.style.removeProperty("--mf-chat-shift");
      raisedChat?.style.removeProperty("--mf-chat-clip");
      raisedChat = null;
      chatShift = 0;
    };
    const raiseChat = (visibleTop: number, visibleBottom: number) => {
      const chat = inputRef.current?.closest<HTMLElement>(".mf-room-chat [data-chat-panel]") ?? null;
      if (chat !== raisedChat) clearChat();
      if (chat === null) return;
      const box = chat.getBoundingClientRect();
      const shift = Math.max(0, box.bottom + chatShift - visibleBottom + 4);
      const clip = Math.max(0, visibleTop - (box.top + chatShift - shift));
      chat.style.setProperty("--mf-chat-shift", `${shift}px`);
      chat.style.setProperty("--mf-chat-clip", `${clip}px`);
      chat.setAttribute("data-keyboard-raised", "");
      chat.toggleAttribute("data-keyboard-clipped", clip > 0.5);
      raisedChat = chat;
      chatShift = shift;
    };

    const write = (kb: number, top: number, visibleHeight?: number) => {
      targetEl?.style.setProperty("--mf-kb-lift", `${kb}px`);
      targetEl?.style.setProperty("--mf-vv-top", `${top}px`);
      if (visibleHeight === undefined) targetEl?.style.removeProperty("--mf-vv-height");
      else targetEl?.style.setProperty("--mf-vv-height", `${visibleHeight}px`);
      liftRef.current = kb;
      const nextOpen = kb > 0;
      if (nextOpen !== openRef.current) {
        openRef.current = nextOpen;
        setOpen(nextOpen);
      }
    };

    const cancelRestore = () => {
      if (!restoreFrame) return;
      cancelAnimationFrame(restoreFrame);
      restoreFrame = 0;
    };
    const read = (confirmRestore = false) => {
      const focused = isInput(document.activeElement);
      if (focused) {
        tracked = true;
        markSheet(inSheetLayer(document.activeElement));
      }
      const viewport = window.visualViewport;
      const visibleTop = viewport?.offsetTop ?? 0;
      const visibleHeight = viewport?.height ?? window.innerHeight;
      const visibleBottom = visibleTop + visibleHeight;
      const room = targetEl?.getBoundingClientRect();
      // 레이아웃 높이도 줄이는 키보드에서는 innerHeight와 visualViewport.height가 같아질 수 있다.
      // 방은 키보드가 열려도 높이를 고정하므로 패널을 배치한 실제 방의 가장자리를 기준으로 잰다.
      const roomBottom = room && room.height > 0 ? room.bottom : window.innerHeight;
      const roomTop = room && room.height > 0 ? room.top : 0;
      const overlap = roomBottom - visibleBottom;
      // 입력 중 뷰포트가 한 번에 전부 복원됐다는 값은 한 프레임 뒤에 확인한다. 정상적인 중간 높이는 즉시 쓴다.
      if (focused && liftRef.current > KB_OPEN_MIN_LIFT && overlap <= 1 && !confirmRestore) {
        if (!restoreFrame) restoreFrame = requestAnimationFrame(() => {
          restoreFrame = 0;
          read(true);
        });
        return;
      }
      cancelRestore();
      if (tracked && (focused || openRef.current) && overlap > (openRef.current ? 1 : KB_OPEN_MIN_LIFT)) {
        write(overlap, Math.max(0, visibleTop - roomTop), visibleHeight);
        if (inSheetRef.current) clearChat();
        else raiseChat(visibleTop, visibleBottom);
      } else {
        tracked = focused;
        if (!focused) markSheet(false);
        clearChat();
        write(0, 0);
      }
    };

    // 한 프레임에 한 번만 계산한다
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        read();
      });
    };

    const clearTimers = () => {
      for (const t of timers) clearTimeout(t);
      timers = [];
    };
    const rereadLater = () => {
      clearTimers();
      timers = REREAD_MS.map((ms) => setTimeout(read, ms));
    };

    const markSheet = (on: boolean) => {
      if (inSheetRef.current === on) return;
      inSheetRef.current = on;
      setInSheet(on);
    };
    const onFocus = (e: Event) => {
      if (isInput(e.target)) tracked = true;
      if (!tracked) return;
      schedule();
      rereadLater();
    };
    const onBlur = (e: Event) => {
      if (!isInput(e.target)) return;
      schedule();
      rereadLater();
    };

    const vv = window.visualViewport;
    vv?.addEventListener("resize", schedule);
    vv?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule);
    // focus·blur 는 거품이 없으므로 캡처로 듣는다(입력칸이 나중에 그려져도 잡는다)
    document.addEventListener("focus", onFocus, true);
    document.addEventListener("blur", onBlur, true);
    read();
    if (tracked) rereadLater();

    return () => {
      vv?.removeEventListener("resize", schedule);
      vv?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule);
      document.removeEventListener("focus", onFocus, true);
      document.removeEventListener("blur", onBlur, true);
      if (raf) cancelAnimationFrame(raf);
      cancelRestore();
      clearTimers();
      clearChat();
      markSheet(false);
      write(0, 0);
    };
  }, [enabled, inputRef, target]);

  return { open, lift, inSheet };
}
