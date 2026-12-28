import { isAlive } from "./alive";
import { phaseDurationOf } from "./discussion";
import { keywordPresentationOf } from "./keywordPresentation";
import { EXEC_REVEAL_AT } from "./phases";
import { humanSeats } from "./roleReadiness";
import type { RoomState } from "./room";

const SKIP_DELAY_MS = 3_000;
const MIN_SKIP_WINDOW_MS = 800;

function phaseSkipDelay(state: RoomState): number | undefined {
  switch (state.phase) {
    case "dayAnnounce":
      return keywordPresentationOf(state) === undefined ? undefined : SKIP_DELAY_MS;
    case "runoff":
      return state.runoff?.step === 1 ? SKIP_DELAY_MS : undefined;
    case "showdown": {
      const turn = state.showdown;
      return turn !== undefined && turn.i >= 0 && turn.i <= 3 && turn.doneAt === undefined ? SKIP_DELAY_MS : undefined;
    }
    case "morning": {
      const victim = state.players.find((player) => player.seat === state.morning?.eliminated);
      // 조사 결과 뒤에 시작하는 아침 발표(2.6초)와, 유언이 있을 때의 편지 접힘(2.6 + 5.42초)을 보호한다.
      return victim?.will ? 8_100 : 4_600;
    }
    case "execution":
      return EXEC_REVEAL_AT + 2_000;
    case "roleReveal":
    case "keyword":
    case "discussion":
    case "defense":
    case "night":
      return SKIP_DELAY_MS;
    default:
      return undefined;
  }
}

/** 단계·차례 시작이나 필수 발표 뒤 얼마간 읽을 시간과 실제로 누를 여유를 보장한다. */
export function phaseSkipOpensAt(state: RoomState): number | undefined {
  const { phase, phaseEndsAt, earlyFrom } = state;
  if (phaseEndsAt === null) return undefined;
  const delay = phaseSkipDelay(state);
  const duration = phaseDurationOf(state);
  if (delay === undefined || duration === null || duration - delay < MIN_SKIP_WINDOW_MS) return undefined;
  const matchingEarly = earlyFrom?.phase === phase && earlyFrom.day === (state.day ?? 0);
  const originalEnd = matchingEarly ? earlyFrom.endsAt : phaseEndsAt;
  const opensAt = (state.phaseStartsAt ?? originalEnd - duration) + delay;
  return opensAt < phaseEndsAt ? opensAt : undefined;
}

/**
 * 동의하는 사람: 산 사람(봇·자리 비움 제외). 봇만 살아남았으면 지켜보는 탈락자가 대신 넘긴다(결정 0144).
 * 밤은 봇이 고르기 전에 끝나지 않게 탈락자가 넘기지 못한다. 다 고르면 스스로 짧아진다.
 */
function skipVoters(state: RoomState) {
  if (state.players.some((p) => isAlive(p) && p.isBot !== true && p.left !== true)) return humanSeats(state);
  if (state.phase === "night") return [];
  return state.players.filter((p) => p.isBot !== true && p.left !== true && p.away !== true);
}

/** 끊긴 지 30초까지는 동의권을 유지하고, 자리 비움이 되면 뺀다(결정 0130). */
export function phaseSkipStatus(state: RoomState, actorId: string) {
  const voters = skipVoters(state);
  const marked = state.phaseSkipVotes ?? [];
  const canVote = voters.some((player) => player.id === actorId);
  return {
    count: voters.filter((player) => marked.includes(player.id)).length,
    total: voters.length,
    canVote,
    pressed: canVote && marked.includes(actorId),
  };
}

/** 매 차례 식별자를 확인해 늦게 도착한 입력이 새 창에 반영되는 것을 막는다. */
export function votePhaseSkip(state: RoomState, actorId: string, opensAt: number, on: boolean, now: number):
  | { ok: true; state: RoomState; unanimous: boolean }
  | { ok: false; error: "WRONG_PHASE" | "BAD_MESSAGE" } {
  if (phaseSkipOpensAt(state) !== opensAt || now < opensAt || state.phaseEndsAt === null || now >= state.phaseEndsAt) {
    return { ok: false, error: "WRONG_PHASE" };
  }
  const { count, total, canVote, pressed } = phaseSkipStatus(state, actorId);
  if (!canVote) return { ok: false, error: "BAD_MESSAGE" };
  if (on === pressed) return { ok: true, state, unanimous: false };
  const current = state.phaseSkipVotes ?? [];
  const phaseSkipVotes = on ? [...current, actorId] : current.filter((id) => id !== actorId);
  return { ok: true, state: { ...state, phaseSkipVotes }, unanimous: on && count + 1 === total };
}
