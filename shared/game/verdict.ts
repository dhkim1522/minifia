// 생사 투표 규칙(결정 0130-4). 순수 모듈이다 — 현재 시각·난수를 읽지 않고, 입력 상태는 바꾸지 않는다.
// 두 구간이다: 던지기 → 공개. 마감 훅 stepVerdict 가 던지기 마감에 집계를 굳혀(verdict.count) 공개로 넘기고, 공개 마감에 처형이나 밤으로 보낸다.
// 변론자와 탈락자, 자리 비움은 유권자가 아니다. 유권자의 과반이 처형을 골라야 통과하고, 누르지 않은 사람은 살리는 쪽으로 센다.
// 던지는 동안에는 던진 좌석만 공개하고(votedSeatsOf), 표 수는 공개 구간에만, 누가 무엇을 던졌는지는 판이 끝난 뒤에만 나간다.
import { isAlive } from "./alive";
import { afterDayOf, VERDICT_CAST_MS, VERDICT_REVEAL_MS, VERDICT_SPARED_MS } from "./phases";
import { majorityOf } from "./nomination";
import type { Player, RoomState } from "./room";
import type { DeadlineResult } from "./tick";
import type { VoteError } from "./discussion";

/** 던질 수 있는 사람: 변론자를 뺀 산 사람. 잠깐 끊긴 사람도 돌아와서 던질 수 있다. */
export function verdictVotersOf(state: RoomState): Player[] {
  return state.players.filter((p) => isAlive(p) && p.seat !== state.verdict?.candidate);
}

/** 분모에 드는 사람: 던질 수 있는 사람 중 자리 비움이 아닌 사람. */
function countedVotersOf(state: RoomState): Player[] {
  return verdictVotersOf(state).filter((p) => p.away !== true);
}

/** 지금이 표를 던지는 구간인가. */
export function verdictOpen(state: RoomState): boolean {
  return state.phase === "verdict" && state.verdict?.count === undefined;
}

/**
 * 생사 투표 한 표(처형 true / 살린다 false). 마감 전까지 바꿀 수 있다.
 * 검사 순서가 계약이다: 구간(던지기가 아니면 WRONG_PHASE) → 행위자(변론자가 아닌 산 사람, 아니면 BAD_MESSAGE)
 * → 값(불리언, 아니면 BAD_MESSAGE) → 같은 값이면 입력 그대로.
 */
export function castVerdict(
  state: RoomState,
  actorId: string,
  agree: boolean,
): { ok: true; state: RoomState } | { ok: false; error: VoteError } {
  if (!verdictOpen(state)) return { ok: false, error: "WRONG_PHASE" };
  const actor = verdictVotersOf(state).find((p) => p.id === actorId);
  if (!actor || typeof agree !== "boolean") return { ok: false, error: "BAD_MESSAGE" };
  if (actor.verdictVote === agree) return { ok: true, state };
  return {
    ok: true,
    state: { ...state, players: state.players.map((p) => (p.id === actorId ? { ...p, verdictVote: agree } : p)) },
  };
}

/** 던진 좌석(오름차순). 무엇을 던졌는지는 없다. */
export function votedSeatsOf(state: RoomState): number[] {
  return verdictVotersOf(state).filter((p) => p.verdictVote !== undefined).map((p) => p.seat).sort((a, b) => a - b);
}

/** 집계: yes 는 처형, no 는 살린다(누르지 않은 사람 포함). 처형이 유권자의 과반이어야 통과한다. 유권자가 없으면 부결이다. */
export function verdictTallyOf(state: RoomState): { yes: number; no: number; passed: boolean } {
  const voters = countedVotersOf(state);
  const yes = voters.filter((p) => p.verdictVote === true).length;
  return { yes, no: voters.length - yes, passed: voters.length > 0 && yes >= majorityOf(voters.length) };
}

/** 지금 구간의 길이(ms). 살아난 날은 "살았다" 를 보여 줄 시간이 더 붙는다. */
export function verdictStepMs(state: RoomState): number {
  const count = state.verdict?.count;
  if (count === undefined) return VERDICT_CAST_MS;
  return count.passed ? VERDICT_REVEAL_MS : VERDICT_SPARED_MS;
}

/** 그날 기록 줄을 바꾼다. 줄이 없으면(단위 시험의 중간 진입) 새로 만든다. */
function patchLog(state: RoomState, patch: Partial<NonNullable<RoomState["voteLog"]>[number]>): NonNullable<RoomState["voteLog"]> {
  const n = state.day ?? 1;
  const log = state.voteLog ?? [];
  const at = log.map((entry) => entry.n).lastIndexOf(n);
  if (at >= 0) return log.map((entry, i) => (i === at ? { ...entry, ...patch } : entry));
  const candidate = state.verdict?.candidate;
  return [...log, { n, exec: { yes: 0, no: 0, passed: false }, cand: candidate === undefined ? {} : { candidate }, ...patch }];
}

/** 마감 훅: 던지기 마감이면 집계를 굳히고 기록한 뒤 공개로(stay), 공개 마감이면 통과는 처형(표의 기본), 부결은 밤으로. */
export function stepVerdict(state: RoomState): DeadlineResult {
  const count = state.verdict?.count;
  if (count === undefined) {
    const { yes, no, passed } = verdictTallyOf(state);
    const votes = countedVotersOf(state)
      .filter((p) => p.verdictVote !== undefined)
      .map((p) => ({ seat: p.seat, agree: p.verdictVote! }))
      .sort((a, b) => a.seat - b.seat);
    const voteLog = patchLog(state, { exec: { yes, no, passed }, votes, ...(passed ? {} : { reason: "rejected" as const }) });
    return { state: { ...state, voteLog, verdict: { ...state.verdict, passed, count: { yes, no, passed } } }, stay: true };
  }
  const players = state.players.map((p) => {
    const { verdictVote: _verdictVote, ...kept } = p;
    return kept;
  });
  const { count: _count, ...verdict } = state.verdict!;
  const next: RoomState = { ...state, players, verdict };
  return count.passed ? { state: next, stay: false } : { state: next, stay: false, next: afterDayOf(state) };
}

/** 변론자가 떠나 심판이 무효가 됐다(결정 0130-10). 기록의 처형을 지운다 — 떠난 사람은 처형된 것이 아니다. */
export function voidTrial(state: RoomState): RoomState {
  const { verdict: _verdict, ...rest } = state;
  const players = state.players.map((p) => {
    const { verdictVote: _verdictVote, ...kept } = p;
    return kept;
  });
  return { ...rest, players, voteLog: patchLog(state, { exec: { yes: 0, no: 0, passed: false } }) };
}
