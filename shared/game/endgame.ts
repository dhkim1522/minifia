// 종료 분기와 종단 단계 진입. 순수 모듈이다 — 현재 시각·전역 난수를 읽지 않고, 입력 상태는 바꾸지 않는다.
//
// 승패는 처형(execution)과 아침(morning)의 마감 훅에서만 판정한다(D-10, Pitfall 19): 진입 훅에서 판정하면 암살 발표 5초가 끊긴다.
// 마감 훅이 next "ended" 를 돌려주면 tick 이 종단 단계로 가고, 아니면 표의 기본 다음 단계(처형 → 밤, 아침 → 낮 시작)로 간다.
// 종료 방 정리는 새 타이머가 아니라 만료(expiresAt)를 앞당기는 것뿐이다: nextWakeAt 이 이미 만료를 알람으로 쓰고, 만료되면 DO 가 방을 닫는다.
// 승리 값 변환은 enterEnded 한 곳: 내부 checkWinner 의 "citizen"·"mafia" → 상태·와이어의 GameWinner "citizenWin"·"mafiaWin"(역할 단어와 겹치지 않는다, Pitfall 10).
import type { GameWinner, SummaryRow } from "../protocol";
import { seatBench } from "./rematch";
import { firstDayAnswerPending } from "./phases";
import type { RoomState } from "./room";
import type { DeadlineResult, RandInt } from "./tick";
import { checkWinner } from "./win";

/** 종료 뒤 방이 남아 있는 시간(D-28). 진입 시각 + 이 값이 기존 만료보다 이르면 만료를 앞당긴다. */
export const ENDED_ROOM_TTL_MS = 30 * 60 * 1000;

const WIRE_WINNER: Readonly<Record<"citizen" | "mafia", GameWinner>> = Object.freeze({
  citizen: "citizenWin",
  mafia: "mafiaWin",
});

function routeByWinner(state: RoomState): DeadlineResult {
  return checkWinner(state) === null ? { state, stay: false } : { state, stay: false, next: "ended" };
}

/**
 * execution 마감 훅: 승패가 났으면 ended(첫날도 정답 공개 단계를 건너뛰고 결과 화면이 정답을 보여 준다 — D-02),
 * 아니면 첫날 키워드 판(firstDayAnswerPending)이면 answerReveal, 그 밖은 기본 다음 단계(night)다. 상태는 바꾸지 않는다.
 */
export function routeAfterExecution(state: RoomState): DeadlineResult {
  const routed = routeByWinner(state);
  if (routed.next === "ended") return routed;
  return firstDayAnswerPending(state) ? { state, stay: false, next: "answerReveal" } : routed;
}

/** morning 마감 훅: 승패가 났으면 ended(아침 5초를 다 보여 준 뒤), 아니면 기본 다음 단계(dayAnnounce). 상태는 바꾸지 않는다. */
export function routeAfterMorning(state: RoomState): DeadlineResult {
  return routeByWinner(state);
}

/**
 * ended 진입 훅: winner 를 와이어 값으로 기록하고 만료를 min(기존, 진입 시각 + 30분)으로 앞당긴다. 난수를 부르지 않는다.
 * 쉬는 사람(bench)이 있으면 승패 판정 뒤에 sat:true 로 players 에 합류시킨다(11-08).
 * 승패가 없으면(마감 훅이 막아 도달할 수 없다) winner 키를 만들지 않는다.
 */
export function enterEnded(state: RoomState, _randInt: RandInt, at: number): RoomState {
  // 승패는 쉬는 사람이 합류하기 전 상태로 판정한다 — 역할 없는 사람이 players 에 들면 checkWinner 가 others 로 센다(D-13).
  const team = checkWinner(state);
  const decided: RoomState = {
    ...state,
    expiresAt: Math.min(state.expiresAt, at + ENDED_ROOM_TTL_MS),
    ...(team === null ? {} : { winner: WIRE_WINNER[team] }),
  };
  // 쉬는 사람은 sat:true 로 합류해 결과에 함께한다(역할 없음, 칭호·명단 제외). 그 판의 숨은 기록도 끝났으므로 방 전원이 같은 결과를 받는다.
  return seatBench(decided);
}

/**
 * 판 요약(결정 0130-8): 그날의 지목·생사 투표(voteLog), 밤 기록(nightLog), 경찰·의사의 일지를 일차별로 합쳐 날짜 오름차순 한 줄씩 만든다.
 * 줄과 하위 객체는 필드별로 새로 만든다 — Player·상태를 펼쳐 복사하지 않는다(Pitfall 22). 값이 있을 때만 키가 생긴다.
 * view 가 ended 단계에서만 이 함수를 부른다 — 판 중에는 어떤 view 에도 실리지 않는다(결정 0020-3, T-04-18).
 */
export function buildSummary(state: RoomState): SummaryRow[] {
  const votes = state.voteLog ?? [];
  const nights = state.nightLog ?? [];
  const guards = state.players.flatMap((p) => (p.treatments ?? []).map((r) => ({ n: r.n, line: { seat: p.seat, target: r.target } })));
  const checks = state.players.flatMap((p) =>
    (p.investigations ?? []).map((r) => ({ n: r.n, line: { seat: p.seat, target: r.target, isMafia: r.isMafia } })),
  );
  const days = [...new Set([...votes, ...nights].map((entry) => entry.n))].sort((a, b) => a - b);
  return days.map((n) => {
    const row: SummaryRow = { n };
    const vote = votes.find((v) => v.n === n);
    if (vote !== undefined) {
      row.exec = { yes: vote.exec.yes, no: vote.exec.no, passed: vote.exec.passed };
      if (vote.cand?.candidate !== undefined) row.exec.candidate = vote.cand.candidate;
      if (vote.votes !== undefined) row.exec.votes = vote.votes.map(({ seat, agree }) => ({ seat, agree }));
      if (vote.points !== undefined) row.points = vote.points.map(({ seat, target }) => ({ seat, target }));
    }
    const night = nights.find((entry) => entry.n === n);
    if (night !== undefined) {
      row.night = night.target === undefined ? { died: night.died } : { target: night.target, died: night.died };
      const guarded = guards.filter((g) => g.n === n).map((g) => g.line);
      const checked = checks.filter((c) => c.n === n).map((c) => c.line);
      if (guarded.length > 0) row.night.guards = guarded;
      if (checked.length > 0) row.night.checks = checked;
    }
    return row;
  });
}
