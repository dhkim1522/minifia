import { useEffect, useState } from "react";
import { PIN_OFF_EXEC_AT } from "../../shared/game/phases";
import type { RoomView } from "../../shared/protocol";
import { executionStartOf, momentAt, VERDICT_ZOOM } from "../game/verdictMoment";

// 판결 순간 시계(UI-SPEC C-1, 22-12 P22-13·P22-14): 처형 단계 진입 시각 T = phaseEndsAt − EXECUTION_MS 를 서버 시각으로 재서
// 막·핀이 끝나는 경계(PIN_OFF_EXEC_AT)에 다시 그린다. 시계는 Date.now()+offset 과 setTimeout 뿐이고(useDayFx 와 같은 방식),
// 입력은 공개 값(단계·마감 시각·day.execution 존재)뿐이라 어느 소켓에서도 같은 값이다 — 역할을 읽지 않는다(L22, T-09.1.1-36).
// 켜짐 조건은 처형자 존재(day.execution)다. 부결·동점·0표는 처형 단계가 없어 켜질 일이 없다.

export interface VerdictMomentState {
  /** 이 view 가 판결 순간(처형 단계 + 처형자 존재)이다 */
  active: boolean;
  /** 어둡게 막이 켜져 있다 */
  darken: boolean;
  /** 카메라 목표 배율: 진행 중 VERDICT_ZOOM, 끝난 뒤 1 (이동은 런타임이 0.6초 ease-in-out 으로 한다) */
  zoom: number;
}

const OFF: VerdictMomentState = { active: false, darken: false, zoom: 1 };
const BOUNDS = [PIN_OFF_EXEC_AT] as const;

export function useVerdictMoment(view: RoomView, offset: number): VerdictMomentState {
  const start = view.phase === "execution" && view.day?.execution !== undefined ? executionStartOf(view) : null;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (start === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      const e = Date.now() + offset - start;
      const next = BOUNDS.find((b) => b > e);
      if (next === undefined) return;
      timer = setTimeout(() => {
        setTick((n) => n + 1);
        arm(); // 일찍 깨어났어도 같은 경계를 다시 건다
      }, next - e);
    };
    arm();
    return () => clearTimeout(timer);
  }, [start, offset]);

  if (start === null) return OFF;
  const elapsed = Date.now() + offset - start;
  const m = momentAt(elapsed);
  return {
    active: true,
    darken: m.darken,
    zoom: elapsed >= PIN_OFF_EXEC_AT ? 1 : VERDICT_ZOOM,
  };
}
