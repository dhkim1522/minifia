// 자리 비움과 이탈(결정 0130). 순수 함수 — 입력을 바꾸지 않고, 시각은 인자 now 로 받는다.
//  - 끊긴 지 30초(AWAY_MS): away 표시. 일찍 넘어가기·건너뛰기·역할 확인·마피아 합의가 그 사람을 더 기다리지 않는다.
//  - 끊긴 지 2분(DROP_MS), 또는 게임 중 스스로 나감: 탈락(alive false, gone). 정체는 알리지 않고 승패만 다시 본다.
//  - 연결된 사람이 하나도 없으면 아무도 건드리지 않는다. 그 방은 emptyGameCloseAt(5분)이 닫는다.
// 방 DO 의 advance 가 tick 앞에서 부른다 — 이 함수가 마감을 앞당기면 이어지는 tick 이 정상 마감 경로로 넘긴다.
import { isAlive } from "./alive";
import { AWAY_MS, DROP_MS, absentees, hostSuccessor, inGame } from "./continuity";
import { shrinkDeadline } from "./early";
import { phaseSkipOpensAt } from "./phaseSkip";
import { afterDayOf } from "./phases";
import { allRolesReady, humanSeats } from "./roleReadiness";
import type { Player, RoomState } from "./room";
import { enterPhase } from "./tick";
import type { RandInt } from "./tick";
import { voidTrial } from "./verdict";
import { checkWinner } from "./win";

/** 판을 떠난 사람의 이번 단계 선택을 지운다 — 떠난 사람의 표·지목은 세지 않는다. */
function dropPlayer(p: Player): Player {
  const { away: _away, nightPick: _night, nightDone: _done, nominate: _nominate, verdictVote: _vote, endVote: _end, ...rest } = p;
  return { ...rest, alive: false, gone: true };
}

/** 스스로 마감 훅에서 승패를 보는 단계. 발표가 끝까지 보이도록 여기서는 끊지 않는다. */
const SETTLES_ITSELF: ReadonlySet<RoomState["phase"]> = new Set(["execution", "morning"]);

/**
 * 사람이 빠진 뒤의 정리: 승패가 났으면 결과로, 변론하던 사람이 떠났으면 밤으로, 남은 사람이 모두 끝냈으면 마감을 당긴다.
 */
function settle(state: RoomState, now: number, randInt: RandInt): RoomState {
  if (!inGame(state)) return state;
  if (!SETTLES_ITSELF.has(state.phase)) {
    if (checkWinner(state) !== null) return enterPhase(state, "ended", now, now, randInt);
    if (state.phase === "defense" || state.phase === "verdict") {
      const accused = state.players.find((p) => p.seat === state.verdict?.candidate);
      if (accused?.gone === true) return enterPhase(voidTrial(state), afterDayOf(state), now, now, randInt);
    }
  }
  if (state.phaseEndsAt === null) return state;
  if (state.phase === "roleReveal" && allRolesReady(state)) return { ...state, phaseEndsAt: Math.min(state.phaseEndsAt, now) };
  const opensAt = phaseSkipOpensAt(state);
  const voters = humanSeats(state);
  const marked = state.phaseSkipVotes ?? [];
  if (opensAt !== undefined && now >= opensAt && voters.length > 0 && voters.every((p) => marked.includes(p.id))) {
    return { ...state, phaseEndsAt: Math.min(state.phaseEndsAt, now) };
  }
  return shrinkDeadline(state, now, { extend: false });
}

/** 끊긴 시간에 따라 자리 비움·탈락을 반영한다. 바뀐 것이 없으면 같은 객체(멱등). */
export function applyAbsence(state: RoomState, now: number, randInt: RandInt): RoomState {
  const mark = new Set<string>();
  const drop = new Set<string>();
  for (const p of absentees(state)) {
    const gap = now - (p.disconnectedAt as number);
    if (gap >= DROP_MS && p.role !== undefined) drop.add(p.id);
    else if (gap >= AWAY_MS && p.away !== true) mark.add(p.id);
  }
  if (mark.size === 0 && drop.size === 0) return state;
  const players = state.players.map((p) => (drop.has(p.id) ? dropPlayer(p) : mark.has(p.id) ? { ...p, away: true as const } : p));
  return settle({ ...state, players }, now, randInt);
}

/**
 * 게임 중 스스로 나가기(결정 0130). 탈락 처리는 2분 이탈과 같고, 돌아올 수 없게 left 를 남긴다.
 * 방장이면 연결된 후보에게 바로 넘긴다. 사람이 아무도 남지 않으면 state 는 null(방을 지운다).
 */
export function leaveGame(state: RoomState, playerId: string, now: number, randInt: RandInt):
  | { ok: true; state: RoomState | null }
  | { ok: false; error: "NOT_IN_ROOM" | "WRONG_PHASE" } {
  if (!inGame(state)) return { ok: false, error: "WRONG_PHASE" };
  const actor = state.players.find((p) => p.id === playerId);
  if (actor === undefined) return { ok: false, error: "NOT_IN_ROOM" };
  const players = state.players.map((p) => {
    if (p.id !== playerId) return p;
    // 이미 탈락해 구경하던 사람은 탈락 이유(처형·밤)를 그대로 두고 나갔다는 표시만 남긴다.
    const next = isAlive(p) ? dropPlayer(p) : p;
    return { ...next, left: true as const, connected: false, connId: null, disconnectedAt: now };
  });
  if (players.every((p) => p.isBot === true || p.left === true)) return { ok: true, state: null };
  const successor = playerId === state.hostId ? hostSuccessor(players, playerId) : undefined;
  return { ok: true, state: settle({ ...state, players, hostId: successor?.id ?? state.hostId }, now, randInt) };
}
