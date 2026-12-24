// 밤 의심과 탈락자 예측(결정 0131). 둘 다 같은 메시지(guess) 하나로 받고, 지금 누가 무엇을 고를 수 있는지는 이 파일이 정한다.
//  - suspect: 밤의 산 시민이 "가장 의심되는 사람"을 고른다. 고르면 그 시민의 밤 행동이 끝난 것이다.
//  - next: 탈락한 사람이 토론부터 지목 공개 전까지 "다음에 쫓겨날 사람"을 고른다.
// 승패·투표·마감 판정에는 쓰지 않는다. 고른 값과 적중 수는 본인 view 에만 싣고, 의심 적중은 역할이 드러나므로 판이 끝난 뒤에만 센다.
// 순수 모듈이다 — 시각·난수를 읽지 않고 입력 상태를 바꾸지 않는다.
import type { GuessKind, GuessTally, WsErrorCode } from "../protocol";
import { isAlive } from "./alive";
import type { Player, RoomState } from "./room";

/** 서버 전용 보관 한 줄: 일차 n 에 좌석 from 이 고른 좌석 to. 날마다 종류별로 한 줄이고 바꾸면 덮어쓴다. */
export interface GuessRow {
  n: number;
  kind: GuessKind;
  from: number;
  to: number;
}

/** 이 사람이 지금 고를 수 있는 것. 없으면 undefined. */
export function guessKindOf(state: RoomState, player: Player): GuessKind | undefined {
  if (player.role === undefined || player.sat === true || player.left === true) return undefined;
  if (isAlive(player)) return state.phase === "night" && player.role === "citizen" ? "suspect" : undefined;
  if (state.phase === "discussion") return "next";
  return state.phase === "nomination" && state.pointing?.step === "pick" ? "next" : undefined;
}

/** 이번 일차에 이미 고른 좌석. */
export function guessOf(state: RoomState, player: Player, kind: GuessKind): number | undefined {
  const n = state.day ?? 1;
  return state.guesses?.find((g) => g.n === n && g.kind === kind && g.from === player.seat)?.to;
}

/** 고르기. 대상은 자신이 아닌 산 사람이고, 마감까지 바꿀 수 있다. 같은 대상을 다시 누르면 같은 상태를 돌려준다. */
export function placeGuess(state: RoomState, actorId: string, target: number): { ok: true; state: RoomState } | { ok: false; error: WsErrorCode } {
  const actor = state.players.find((p) => p.id === actorId);
  if (actor === undefined) return { ok: false, error: "BAD_MESSAGE" };
  const kind = guessKindOf(state, actor);
  if (kind === undefined) return { ok: false, error: "WRONG_PHASE" };
  const to = state.players.find((p) => p.seat === target);
  if (to === undefined || to.id === actorId || !isAlive(to)) return { ok: false, error: "BAD_MESSAGE" };
  if (guessOf(state, actor, kind) === target) return { ok: true, state };
  const n = state.day ?? 1;
  const kept = (state.guesses ?? []).filter((g) => !(g.n === n && g.kind === kind && g.from === actor.seat));
  return {
    ok: true,
    state: {
      ...state,
      guesses: [...kept, { n, kind, from: actor.seat, to: target }],
      ...(kind === "suspect" ? { players: state.players.map((p) => (p.id === actorId ? { ...p, nightDone: true as const } : p)) } : {}),
    },
  };
}

/** 그날 처형된 좌석. 처형 단계에 들어서기 전이거나 아무도 쫓겨나지 않은 날은 undefined. */
function expelledOn(state: RoomState, n: number): number | undefined {
  const today = state.day ?? 1;
  const settled = n < today || (n === today && ["execution", "answerReveal", "night", "morning", "ended"].includes(state.phase));
  if (!settled) return undefined;
  const vote = state.voteLog?.find((v) => v.n === n);
  return vote?.exec.passed === true ? vote.cand?.candidate : undefined;
}

/** 본인 적중 수. 예측은 누군가 쫓겨난 날만 세고, 의심은 판이 끝난 뒤에만 만든다. 센 것이 없으면 키가 없다. */
export function guessTallyOf(state: RoomState, player: Player): { suspect?: GuessTally; next?: GuessTally } | undefined {
  const mine = (state.guesses ?? []).filter((g) => g.from === player.seat);
  const next = mine.filter((g) => g.kind === "next" && expelledOn(state, g.n) !== undefined);
  const suspect = state.phase === "ended" ? mine.filter((g) => g.kind === "suspect") : [];
  if (next.length === 0 && suspect.length === 0) return undefined;
  const mafia = new Set(state.players.filter((p) => p.role === "mafia").map((p) => p.seat));
  return {
    ...(suspect.length > 0 ? { suspect: { hits: suspect.filter((g) => mafia.has(g.to)).length, of: suspect.length } } : {}),
    ...(next.length > 0 ? { next: { hits: next.filter((g) => expelledOn(state, g.n) === g.to).length, of: next.length } } : {}),
  };
}
