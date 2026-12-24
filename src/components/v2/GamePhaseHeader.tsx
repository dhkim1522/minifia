import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { RoomView } from "../../../shared/protocol";
import { hostTimeOf } from "../../game/hostLine";
import { keywordPresentationOf } from "../../game/keywordView";
import { timerTone, useCountdown } from "../../net/countdown";
import type { TimerTone } from "../../net/countdown";
import { useEarlyCalm } from "../../net/earlyCalm";
import { PhaseSkip } from "./PhaseSkip";
import type { PhaseSkipControls } from "./PhaseSkip";
import { useReducedMotion } from "../../net/useReducedMotion";
import "../../styles/phase-gauge.css";

interface GamePhaseHeaderProps {
  title: string;
  view: RoomView;
  offset: number;
  extra: ReactNode;
  timeless?: boolean;
  turnGauge?: ReactNode;
  epoch?: number;
  skipControls?: PhaseSkipControls;
}

export function GamePhaseHeader({ title, view, offset, extra, timeless, turnGauge, epoch, skipControls }: GamePhaseHeaderProps) {
  const { phaseEndsAt, phaseDurationMs } = view;
  const early = useEarlyCalm(view, epoch);
  const presentation = keywordPresentationOf(view);
  const hasTime = !timeless && phaseEndsAt !== null && phaseDurationMs !== null
    && (presentation !== undefined || (view.phase !== "dayAnnounce" && hostTimeOf(view)));
  return (
    <div className="mf-game-phase-header" data-phase-header="" data-discussion-header={view.phase === "discussion" ? "" : undefined} data-early={early ? "" : undefined}>
      <span className="mv-phase__line">
        <span className="mv-phase__title">{title}</span>
      </span>
      {turnGauge ?? (hasTime ? (
        <PhaseTimeGauge
          key={`${view.round ?? 1}:${view.day?.n ?? 0}:${view.phase}:${presentation?.order ?? 0}`}
          endsAt={phaseEndsAt}
          duration={phaseDurationMs}
          offset={offset}
          calm={early}
        />
      ) : null)}
      <div className="mf-game-phase-header__actions">
        {skipControls ? <PhaseSkip view={view} offset={offset} {...skipControls} /> : null}
        {extra}
      </div>
    </div>
  );
}

function PhaseTimeGauge({ endsAt, duration, offset, calm }: { endsAt: number; duration: number; offset: number; calm: boolean }) {
  const { seconds, remainingMs, ratio } = useCountdown(endsAt, duration, offset);
  return <PhaseGauge seconds={seconds} ratio={ratio} tone={calm ? "calm" : timerTone(remainingMs, duration)} clock={{ endsAt, duration, offset }} />;
}

interface GaugeClock {
  endsAt: number;
  duration: number;
  offset: number;
}

export function PhaseGauge({ seconds, ratio, tone, clock }: { seconds: number; ratio: number; tone: TimerTone; clock?: GaugeClock }) {
  const fill = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  const { endsAt, duration, offset } = clock ?? {};

  useLayoutEffect(() => {
    const bar = fill.current;
    if (reduced || !bar?.animate || endsAt === undefined || duration === undefined || duration <= 0 || offset === undefined) return;
    let animation: Animation | undefined;
    // React updates the label and color. The browser moves the fill on a single timeline.
    const sync = () => {
      animation?.cancel();
      animation = bar.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], {
        duration,
        delay: endsAt - (Date.now() + offset) - duration,
        easing: "linear",
        fill: "both",
      });
      // Timing corrections and phase changes cancel the preceding animation.
      void animation.finished.catch(() => {});
    };
    const onVisible = () => { if (!document.hidden) sync(); };
    sync();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      animation?.cancel();
    };
  }, [endsAt, duration, offset, reduced]);

  return (
    <>
      <span className="mf-phase-gauge" data-phase-gauge="" data-tone={tone} role="timer" aria-label={`남은 시간 ${seconds}초`}>
        <span ref={fill} className="mf-phase-gauge__fill" aria-hidden="true" style={{ transform: `scaleX(${ratio})` }} />
      </span>
      {/* 막대가 색을 바꾸는 마지막 10초에만 숫자를 함께 센다(결정 0134). 읽어 주는 값은 막대 하나다. */}
      {tone !== "calm" && seconds > 0 ? <span key={seconds} className="mf-phase-seconds" data-phase-seconds="" data-tone={tone} aria-hidden="true">{seconds}</span> : null}
    </>
  );
}
