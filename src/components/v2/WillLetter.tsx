import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, Ref } from "react";
import "../../styles/letter.css";
import "../../styles/penFont.css";
import { emitSignal } from "../../audio/signals";
import { LETTER_FOLD_MS, LETTER_READ_MS, LETTER_RISE_MS, LETTER_SEAL_AT_MS } from "../../game/willLetter";
import type { WillLetter as WillLetterState } from "../../net/useWillLetter";
import { Button } from "../Button";
import { WillSeal } from "./WillSeal";

export interface WillLetterProps {
  letter: WillLetterState;
  reducedMotion: boolean;
  withAnnounce?: boolean;
  ref?: Ref<HTMLDivElement>;
  onLive?: (live: boolean) => void;
}

const css = (vars: Record<string, string>): CSSProperties => vars as CSSProperties;

// 편지지가 올라오면 본문 전체가 보인다. 읽기 시간 또는 이 화면의 닫기 버튼이 편지를 접는다.
export function WillLetter({ letter, reducedMotion, withAnnounce, ref, onLive }: WillLetterProps) {
  const { text, name, t0 } = letter;
  const [run, setRun] = useState<{ key: number; elapsed: number } | null>(null);
  const closing = useRef(false);
  const [folding, setFolding] = useState(false);
  const [gone, setGone] = useState(false);
  const [scrollable, setScrollable] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const foldTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fold = useCallback((animate: boolean) => {
    if (closing.current) return;
    closing.current = true;
    if (!animate) {
      setGone(true);
      return;
    }
    emitSignal({ kind: "willClose" });
    if (reducedMotion) {
      setGone(true);
      return;
    }
    setFolding(true);
    foldTimer.current = setTimeout(() => setGone(true), LETTER_FOLD_MS);
  }, [reducedMotion]);
  useEffect(() => () => clearTimeout(foldTimer.current), []);

  useEffect(() => {
    const start = () => {
      const elapsed = Date.now() - t0;
      if (elapsed >= LETTER_READ_MS) fold(false);
      else if (elapsed >= 0) setRun({ key: 1, elapsed });
    };
    const remaining = t0 - Date.now();
    const reveal = remaining > 0 ? setTimeout(start, remaining) : undefined;
    if (reveal === undefined) start();
    const expire = setTimeout(() => fold(document.visibilityState !== "hidden"), Math.max(0, remaining + LETTER_READ_MS));
    const onVisible = () => {
      if (document.visibilityState === "hidden" || closing.current) return;
      const elapsed = Date.now() - t0;
      if (elapsed >= LETTER_READ_MS) fold(false);
      else if (elapsed >= 0) setRun((previous) => ({ key: (previous?.key ?? 0) + 1, elapsed }));
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(reveal);
      clearTimeout(expire);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [t0, fold]);

  const shown = run !== null && !gone && text.trim() !== "";
  const runKey = run?.key;
  useEffect(() => {
    const body = bodyRef.current;
    if (body === null) return;
    const measure = () => setScrollable(body.scrollHeight > body.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    if (body.firstElementChild !== null) observer.observe(body.firstElementChild);
    return () => observer.disconnect();
  }, [shown, runKey]);
  useEffect(() => {
    onLive?.(shown && !folding);
    return () => onLive?.(false);
  }, [shown, folding, onLive]);

  if (!shown || run === null) return null;
  const delay = (at: number) => String(at - run.elapsed) + "ms";
  return (
    <div className={["mf-letter", reducedMotion ? "is-still" : "", folding ? "is-folding" : "", withAnnounce ? "is-morning" : ""].filter(Boolean).join(" ")} data-will-letter="" ref={ref}
      style={css({
        "--lw-rise-delay": delay(0), "--lw-rise-duration": `${LETTER_RISE_MS}ms`,
        "--lw-fold-duration": `${LETTER_FOLD_MS}ms`, "--lw-read-duration": `${LETTER_READ_MS}ms`,
      })}>
      <span className="mf-letter__read" data-will-read="" role="status">{name} 님의 유언: {text}</span>
      <div key={run.key} className="mf-letter__fold">
        <div className="mf-letter__rise">
          <div className="mf-letter__paper">
            <p className="mf-letter__head" data-will-head="" aria-hidden="true">
              <span className="mf-letter__author">{name}</span>{" "}<span>님의 유언</span>
            </p>
            <div ref={bodyRef} className="mf-letter__text" aria-hidden={scrollable ? undefined : true}
              data-will-scroll={scrollable ? "" : undefined} tabIndex={scrollable ? 0 : undefined}
              role={scrollable ? "region" : undefined} aria-label={scrollable ? "유언 본문" : undefined}>
              <p className="mf-letter__line" data-will-line="">{text}</p>
            </div>
            <WillSeal delay={delay(LETTER_SEAL_AT_MS)} />
          </div>
        </div>
        <div className="mf-letter__guide">
          <div className="mf-letter__reading" aria-hidden="true">
            <p className="mf-letter__guide-text" data-will-guide="">채팅에도 남아요</p>
            <div className="mf-letter__bar"><div className="mf-letter__fill" /></div>
          </div>
          <Button variant="secondary" className="mf-letter__close" data-will-close="" disabled={folding} onClick={() => fold(true)}>닫기</Button>
        </div>
      </div>
    </div>
  );
}
