// 게임 중 내보내기 투표(결정 0135). 연결된 사람의 과반이 같은 사람을 고르면 그 사람은 스스로 나간 것과 같이 처리한다.
// 누가 눌렀는지는 아무에게도 보내지 않고, 대상에게는 투표가 있다는 것도 알리지 않는다. 봇은 표도 대상도 아니다.
// 순수 모듈이다 — 시각·난수를 읽지 않고 입력 상태를 바꾸지 않는다.
import type { ExpelView, WsErrorCode } from "../protocol";
import { inGame } from "./continuity";
import type { Player, RoomState } from "./room";

/** 서버 전용 보관 한 줄: 좌석 from 이 좌석 to 를 내보내자고 했다. */
export interface ExpelVote {
  from: number;
  to: number;
}

/** 혼자서는 누구도 내보낼 수 없다. */
const EXPEL_MIN = 2;

const present = (p: Player): boolean => p.isBot !== true && p.left !== true && p.sat !== true;

/** 대상을 뺀, 지금 연결된 사람들. 탈락한 사람도 같은 방에 있으므로 함께 센다. */
const votersOn = (state: RoomState, seat: number): Player[] => state.players.filter((p) => present(p) && p.connected && p.seat !== seat);

const needFor = (voters: number): number => Math.max(EXPEL_MIN, Math.floor(voters / 2) + 1);

function tallyOn(state: RoomState, seat: number): { n: number; need: number } {
  const voters = votersOn(state, seat);
  const from = new Set((state.expelVotes ?? []).filter((v) => v.to === seat).map((v) => v.from));
  return { n: voters.filter((p) => from.has(p.seat)).length, need: needFor(voters.length) };
}

/** 누르거나 거둔다. passed 가 true 면 과반이 찼다 — 실제로 내보내는 일은 방이 한다. */
export function voteExpel(state: RoomState, actorId: string, seat: number, on: boolean):
  | { ok: true; state: RoomState; targetId: string; passed: boolean }
  | { ok: false; error: WsErrorCode } {
  if (!inGame(state)) return { ok: false, error: "WRONG_PHASE" };
  const actor = state.players.find((p) => p.id === actorId);
  const target = state.players.find((p) => p.seat === seat);
  if (actor === undefined || !present(actor) || target === undefined || !present(target) || target.id === actorId) return { ok: false, error: "BAD_MESSAGE" };
  if (votersOn(state, seat).length < EXPEL_MIN) return { ok: false, error: "CANNOT_KICK" };
  const votes = state.expelVotes ?? [];
  const has = votes.some((v) => v.from === actor.seat && v.to === seat);
  const next = has === on
    ? state
    : { ...state, expelVotes: on ? [...votes, { from: actor.seat, to: seat }] : votes.filter((v) => !(v.from === actor.seat && v.to === seat)) };
  const { n, need } = tallyOn(next, seat);
  return { ok: true, state: next, targetId: target.id, passed: n >= need };
}

/** 본인 view 에 실을 진행 중인 투표. 자기 자신에 대한 것은 넣지 않는다. 없으면 undefined. */
export function expelViewOf(state: RoomState, me: Player): ExpelView[] | undefined {
  if (!inGame(state) || !present(me)) return undefined;
  const votes = state.expelVotes ?? [];
  const rows = [...new Set(votes.map((v) => v.to))]
    .filter((seat) => seat !== me.seat && state.players.some((p) => p.seat === seat && present(p)))
    .sort((a, b) => a - b)
    .map((seat): ExpelView => ({
      seat,
      ...tallyOn(state, seat),
      ...(votes.some((v) => v.from === me.seat && v.to === seat) ? { mine: true as const } : {}),
    }))
    .filter((row) => row.n > 0);
  return rows.length > 0 ? rows : undefined;
}
