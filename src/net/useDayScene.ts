// 낮의 긴장 박자 시계(결정 0130): 박자가 바뀌는 순간에 맞춰 setTimeout 하나만 건다. 입력은 공개 값과 서버 시각뿐이다.
import { useEffect, useState } from "react";
import type { RoomView } from "../../shared/protocol";
import { daySceneOf, nextBeatAt, type DayScene } from "../game/dayScene";

/** offset = 서버시각 − 로컬시각(ms) */
export function useDayScene(view: RoomView, offset: number): DayScene | null {
  const [tick, setTick] = useState(0);
  const now = Date.now() + offset;
  const next = nextBeatAt(view, now);

  useEffect(() => {
    if (next === null) return;
    // 타이머가 조금 일찍 울려도 같은 박자를 다시 건다(tick)
    const id = setTimeout(() => setTick((t) => t + 1), Math.max(0, next - (Date.now() + offset)));
    return () => clearTimeout(id);
  }, [next, offset, tick]);

  useEffect(() => {
    const onVisible = () => setTick((t) => t + 1);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  return daySceneOf(view, now);
}
