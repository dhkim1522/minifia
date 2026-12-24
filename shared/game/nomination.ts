// 동시 지목 규칙(결정 0130-2). 순수 모듈이다 — 현재 시각·난수를 읽지 않고, 입력 상태는 바꾸지 않는다.
// 두 구간이다: 고르기(pick) → 공개(reveal). 진입 훅 enterNomination 이 고르기를 열고, 마감 훅 stepNomination 이 공개로 넘긴 뒤 집계한다.
// 고르는 동안의 선택은 Player.nominate(서버 전용)에만 있고 뷰에는 몇 명이 골랐는지만 간다. 공개로 넘어갈 때 줄을 굳혀 두고 개인 키는 지운다 —
// 공개 중에 누가 나가도 모두가 본 화면과 집계가 어긋나지 않는다.
// 전원이 고르면 마감을 줄이는 일은 early.ts, 새 마감을 거는 일은 tick.ts 가 한다.
import type { PointLine } from "../protocol";
import { isAlive } from "./alive";
import { afterDayOf, POINT_PICK_MS, POINT_REVEAL_MS } from "./phases";
import type { RoomState } from "./room";
import type { DeadlineResult } from "./tick";
import type { VoteError } from "./discussion";
import { RULES } from "./ruleset";
import { startRunoff } from "./runoff";

/** 과반 수 = ⌊n ÷ 2⌋ + 1 (2명 → 2, 5명 → 3, 8명 → 5). */
export function majorityOf(count: number): number {
  return Math.floor(count / 2) + 1;
}

/** 지금 지목 줄(좌석 오름차순). 공개 구간이면 굳혀 둔 줄, 고르는 중이면 산 행위자가 산 대상을 고른 것만. 고르는 중의 줄은 서버 밖으로 나가지 않는다. */
export function pointLinesOf(state: RoomState): PointLine[] {
  if (state.pointing?.step === "reveal") return state.pointing.lines.map(({ seat, target }) => ({ seat, target }));
  const living = new Set(state.players.filter(isAlive).map((p) => p.seat));
  return state.players
    .filter((p) => isAlive(p) && p.nominate !== undefined && living.has(p.nominate))
    .map((p) => ({ seat: p.seat, target: p.nominate! }))
    .sort((a, b) => a.seat - b.seat);
}

/** 집계: 최다 득표가 한 명이면 leader. 동률·0표면 leader 가 없다(난수로 고르지 않는다). leaders 는 최다 득표자 전원(좌석 오름차순). */
export function tallyPoints(state: RoomState): {
  votes: PointLine[];
  counts: Record<number, number>;
  leader?: number;
  leaders: number[];
} {
  const votes = pointLinesOf(state);
  const counts: Record<number, number> = {};
  for (const v of votes) counts[v.target] = (counts[v.target] ?? 0) + 1;
  const top = Math.max(0, ...Object.values(counts));
  const leaders = Object.entries(counts)
    .filter(([, count]) => count === top && top > 0)
    .map(([seat]) => Number(seat))
    .sort((a, b) => a - b);
  return leaders.length === 1 ? { votes, counts, leader: leaders[0]!, leaders } : { votes, counts, leaders };
}

/** 고르기 구간의 공개 값: 고른 사람 수와 자리에 있는 산 사람 수. 누가 골랐는지는 없다. */
export function pickedCountOf(state: RoomState): { count: number; total: number } {
  const voters = state.players.filter((p) => isAlive(p) && p.away !== true);
  return { count: voters.filter((p) => p.nominate !== undefined).length, total: voters.length };
}

function withoutPicks(state: RoomState): RoomState["players"] {
  return state.players.map((p) => {
    const { nominate: _nominate, ...kept } = p;
    return kept;
  });
}

/** 지목 진입: 남은 선택을 지우고 고르기 구간을 연다. */
export function enterNomination(state: RoomState): RoomState {
  return { ...state, players: withoutPicks(state), pointing: { step: "pick" } };
}

/** 지금 구간의 길이(ms). */
export function nominationStepMs(state: RoomState): number {
  return state.pointing?.step === "reveal" ? POINT_REVEAL_MS : POINT_PICK_MS;
}

/** 마감 훅: 고르기 마감이면 선택을 굳혀 공개로(stay), 공개 마감이면 집계한다. */
export function stepNomination(state: RoomState): DeadlineResult {
  if (state.pointing?.step !== "pick") return resolveNomination(state);
  return {
    state: { ...state, players: withoutPicks(state), pointing: { step: "reveal", lines: pointLinesOf(state) } },
    stay: true,
  };
}

/**
 * 집계(결정 0130-2). 최다가 한 명이면 그 사람을 변론자로 두고 표의 기본 다음 단계(defense)로 간다.
 * 동률·0표면 처형 없이 afterDayOf(밤)로 가고 기록에 이유를 남긴다. 그 사이 떠난 사람은 변론자가 되지 않는다.
 * 그날 voteLog 줄은 여기서 만든다 — 누가 누구를 가리켰는지는 판이 끝난 뒤에만 공개된다.
 */
export function resolveNomination(state: RoomState): DeadlineResult {
  const { votes, leader: top, leaders } = tallyPoints(state);
  const leader = state.players.some((p) => p.seat === top && isAlive(p)) ? top : undefined;
  const { pointing: _pointing, verdict: _verdict, ...rest } = state;
  const runoff = RULES.runoff && leaders.length === 2;
  const reason = top !== undefined || runoff ? {} : { reason: (votes.length === 0 ? "noVotes" : "tie") as "noVotes" | "tie" };
  const next: RoomState = {
    ...rest,
    players: withoutPicks(state),
    voteLog: [
      ...(state.voteLog ?? []),
      {
        n: state.day ?? 1,
        exec: { yes: 0, no: 0, passed: false },
        cand: top === undefined ? {} : { candidate: top },
        points: votes,
        ...reason,
      },
    ],
    ...(leader === undefined ? {} : { verdict: { passed: false, candidate: leader } }),
  };
  if (runoff) return { state: startRunoff(next, [leaders[0]!, leaders[1]!]), stay: false, next: "runoff" };
  return leader === undefined ? { state: next, stay: false, next: afterDayOf(state) } : { state: next, stay: false };
}

/**
 * 지목 한 번. 마감 전까지 바꿀 수 있고 취소는 없다.
 * 검사 순서가 계약이다: 구간(지목 단계의 고르기가 아니면 WRONG_PHASE) → 행위자(방에 있는 산 사람, 아니면 BAD_MESSAGE)
 * → 대상(앉은 산 사람이고 자기 자신이 아님, 아니면 BAD_MESSAGE) → 같은 값이면 입력 그대로.
 */
export function castPoint(
  state: RoomState,
  actorId: string,
  target: number,
): { ok: true; state: RoomState } | { ok: false; error: VoteError } {
  if (state.phase !== "nomination" || state.pointing?.step !== "pick") return { ok: false, error: "WRONG_PHASE" };
  const actor = state.players.find((p) => p.id === actorId);
  if (!actor || !isAlive(actor)) return { ok: false, error: "BAD_MESSAGE" };
  const chosen = state.players.find((p) => p.seat === target);
  if (!chosen || !isAlive(chosen) || chosen.seat === actor.seat) return { ok: false, error: "BAD_MESSAGE" };
  if (actor.nominate === target) return { ok: true, state };
  return { ok: true, state: { ...state, players: state.players.map((p) => (p.id === actorId ? { ...p, nominate: target } : p)) } };
}
