import type { RoomView } from "../../shared/protocol";

/** 첫날 정답 공개 연출에 쓰는 제시어. */
export function keywordAnswerOf(view: RoomView): string | undefined {
  return view.phase === "answerReveal" && view.day?.n === 1 ? view.day.keyword?.answer : undefined;
}

/** 첫날 답안 발표의 현재 차례만 읽는다. */
export function keywordPresentationOf(view: RoomView) {
  return view.phase === "dayAnnounce" && view.day?.n === 1 ? view.day.keyword?.presentation : undefined;
}

/** 지금 바라볼 발표자. 두 명을 함께 열면 절반이 지났을 때 옆 사람에게 시선을 옮긴다(결정 0134). */
export function answerFocusOf(view: RoomView, now: number): { seat: number; at: number; next: number | null } | undefined {
  const turn = keywordPresentationOf(view);
  if (turn === undefined || view.phaseEndsAt === null || view.phaseDurationMs === null) return undefined;
  const at = view.phaseEndsAt - view.phaseDurationMs;
  if (turn.second === undefined) return { seat: turn.seat, at, next: null };
  const half = at + view.phaseDurationMs / 2;
  return now < half ? { seat: turn.seat, at, next: half } : { seat: turn.second.seat, at: half, next: null };
}
