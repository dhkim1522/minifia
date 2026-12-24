import { useEffect, useState } from "react";
import type { RoomView } from "../../shared/protocol";
import { answerFocusOf } from "../game/keywordView";

/** 답안 발표에서 지금 바라볼 자리. 두 명을 함께 열 때만 절반에서 한 번 다시 그린다. offset = 서버시각 − 로컬시각(ms) */
export function useAnswerFocus(view: RoomView, offset: number) {
  const [tick, setTick] = useState(0);
  const focus = answerFocusOf(view, Date.now() + offset);
  const next = focus?.next ?? null;
  useEffect(() => {
    if (next === null) return;
    const id = setTimeout(() => setTick((t) => t + 1), Math.max(0, next - (Date.now() + offset)));
    return () => clearTimeout(id);
  }, [next, offset, tick]);
  return focus;
}
