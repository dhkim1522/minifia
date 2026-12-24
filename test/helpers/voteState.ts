// 투표 단계 상태를 실제 전이(startGame, tick)와 실제 투표 주입(castPoint, castVerdict)으로 만드는 테스트 도우미.
// 낮 순서는 토론 → 동시 지목 → 최후 변론 → 생사 투표 → 처형이다(결정 0130).
// 테스트에서만 import 한다 — 서버는 쓰지 않는다. 상태를 손으로 짜 맞추지 않는 이유(Pitfall 12): view.test.ts 의 stateAt 처럼
// "다음 단계 표" 만 따라가면 분기 단계(지목 결과에 따라 갈리는 단계)에 닿지 못하고, 손으로 만든 상태는 규칙이 바뀌어도 초록으로 남는다.
// 난수는 seededRandInt 로 주입한다(시드가 같으면 같은 판).
import { isAlive } from "../../shared/game/alive";
import { attachConnection, createRoomState, joinRoom, startGame } from "../../shared/game/room";
import type { RoomState } from "../../shared/game/room";
import { tick } from "../../shared/game/tick";
import { keywordPickerNow } from "./keyword";
import { castPoint, nominationStepMs, stepNomination } from "../../shared/game/nomination";
import { SHOWDOWN_POINT_MS, SHOWDOWN_TURN_MS } from "../../shared/game/phases";
import { castRunoffVote, runoffStepMs, stepRunoff } from "../../shared/game/runoff";
import { acceptLastWord, castShowdownPoint, showdownStepMs, stepShowdown } from "../../shared/game/showdown";
import { castVerdict, stepVerdict, verdictStepMs, verdictVotersOf } from "../../shared/game/verdict";
import type { PhaseId } from "../../shared/protocol";
import { seededRandInt } from "./seededRandom";

export const START_AT = 10_000;

/** 지목에서 한 사람이 뽑혀야 닿는 낮 단계. */
const PAST_NOMINATION: ReadonlySet<PhaseId> = new Set<PhaseId>(["defense", "verdict", "execution"]);

/**
 * n 명이 모두 연결된 대기실. id·token 은 서로의 부분 문자열이 아니다(누출 검사가 부분 문자열로 훑는다).
 */
export function lobbyOf(n: number): RoomState {
  const created = createRoomState({
    code: "000420",
    hostId: "player-id-0000-aaaa",
    hostToken: "token-secret-0000-aaaa-0123456789",
    hostNickname: "이름0",
    now: 0,
  });
  if (!created.ok) throw new Error("createRoomState failed");
  let state = attachConnection(created.state, "player-id-0000-aaaa", "conn-0");
  for (let i = 1; i < n; i += 1) {
    const id = `player-id-000${i}-aaaa`;
    const joined = joinRoom(state, { playerId: id, token: `token-secret-000${i}-aaaa-0123456789`, nickname: `이름${i}` });
    if (!joined.ok) throw new Error(`joinRoom failed: ${joined.error}`);
    state = attachConnection(joined.state, id, `conn-${i}`);
  }
  return state;
}

/**
 * 다음 단계 표를 따라 목표 단계의 첫 순간까지. 목표가 변론·생사 투표·처형이면 지목에서 가장 낮은 시민 좌석을 모두가 가리키고,
 * 처형이면 생사 투표를 만장일치로 통과시킨다. 아무도 누르지 않은 판은 지목 뒤 밤으로 간다. 후보를 고르려면 stateWithVerdict.
 */
export function startedAt(n: number, seed: number, phase: PhaseId): RoomState {
  return startedFrom(lobbyOf(n), seed, phase);
}

/** startedAt 과 같되 대기실을 직접 준다(봇이 낀 테스트 방처럼 lobbyOf 와 다른 방). */
export function startedFrom(lobby: RoomState, seed: number, phase: PhaseId): RoomState {
  const started = startGame(lobby, lobby.hostId, START_AT, seededRandInt(seed), keywordPickerNow());
  if (!started.ok) throw new Error(`startGame failed: ${started.error}`);
  let state = started.state;
  for (let guard = 0; state.phase !== phase; guard += 1) {
    if (state.phaseEndsAt === null || guard > 60) throw new Error(`cannot reach ${phase}`);
    if (state.phase === "nomination" && state.pointing?.step === "pick" && PAST_NOMINATION.has(phase)) {
      state = castPoints(state, everyoneAt(state, candidateSeatOf(state, "citizen")!));
    }
    if (state.phase === "verdict" && state.verdict?.count === undefined && phase === "execution") state = revealVerdict(state, unanimous(state, true));
    state = tick(state, state.phaseEndsAt!, seededRandInt(seed + 1));
  }
  return state;
}

const seatToId = (state: RoomState, seat: number): string => {
  const player = state.players.find((p) => p.seat === seat);
  if (!player) throw new Error(`no player at seat ${seat}`);
  return player.id;
};

/**
 * seat → 지목 대상 seat 를 실제 castPoint 로 주입하고(고르기 구간이어야 한다) 고르기 마감을 지나 공개 구간까지. 거부되면 테스트 준비가 틀린 것이다.
 * 돌려주는 상태의 다음 tick(phaseEndsAt) 이 집계한다.
 */
export function castPoints(state: RoomState, targetBySeat: Record<number, number>): RoomState {
  let s = state;
  for (const [seat, target] of Object.entries(targetBySeat)) {
    const result = castPoint(s, seatToId(s, Number(seat)), target);
    if (!result.ok) throw new Error(`castPoint rejected seat ${seat}: ${result.error}`);
    s = result.state;
  }
  const at = s.phaseEndsAt!;
  const r = stepNomination(s);
  if (!r.stay) throw new Error("castPoints: 고르기 구간이 아니다");
  return { ...r.state, phaseEndsAt: at + nominationStepMs(r.state) };
}

/**
 * 지목 단계 첫 순간 상태에서 phase 가 바뀔 때까지 마감 사슬을 따라가 지목 전체 길이(ms)를 돌려준다(아무도 안 던진 경우).
 * 시작 시각은 첫 마감 − 첫 단계 길이다.
 * 지목 단계가 아닌 상태를 받으면 Error.
 */
export function nominationSpanMs(state: RoomState, seed: number): number {
  if (state.phase !== "nomination" || state.phaseEndsAt === null) throw new Error(`expected nomination, got ${state.phase}`);
  const start = state.phaseEndsAt - nominationStepMs(state);
  let s = state;
  let last = state.phaseEndsAt;
  for (let guard = 0; s.phase === "nomination"; guard += 1) {
    if (s.phaseEndsAt === null || guard > 400) throw new Error("nomination chain did not end");
    last = s.phaseEndsAt;
    s = tick(s, last, seededRandInt(seed));
  }
  return last - start;
}

/** 산 사람 모두가 candidateSeat 를 가리키고, 그 사람은 다른 한 명을 가리키는 표. */
export function everyoneAt(state: RoomState, candidateSeat: number): Record<number, number> {
  const alive = state.players.filter(isAlive).sort((a, b) => a.seat - b.seat);
  const other = alive.find((p) => p.seat !== candidateSeat)!;
  return Object.fromEntries(alive.map((p) => [p.seat, p.seat === candidateSeat ? other.seat : candidateSeat]));
}

/** 던질 수 있는 사람 전원이 같은 쪽을 고른 표. */
export function unanimous(state: RoomState, agree: boolean): Record<number, boolean> {
  return Object.fromEntries(verdictVotersOf(state).map((p) => [p.seat, agree]));
}

/** seat → 처형 여부를 주입하고 던지기 마감을 지나 공개 구간까지. 다음 tick(phaseEndsAt) 이 처형이나 밤으로 보낸다. */
export function revealVerdict(state: RoomState, agreeBySeat: Record<number, boolean>): RoomState {
  const cast = castVerdicts(state, agreeBySeat);
  const at = cast.phaseEndsAt!;
  const r = stepVerdict(cast);
  return { ...r.state, phaseEndsAt: at + verdictStepMs(r.state) };
}

/** seat → 처형 여부를 실제 castVerdict 로 주입한다(생사 투표의 던지기 구간이어야 한다). 변론자는 던질 수 없다. 거부되면 테스트 준비가 틀린 것이다. */
export function castVerdicts(state: RoomState, agreeBySeat: Record<number, boolean>): RoomState {
  let current = state;
  for (const [seat, agree] of Object.entries(agreeBySeat)) {
    const result = castVerdict(current, seatToId(current, Number(seat)), agree);
    if (!result.ok) throw new Error(`castVerdict rejected seat ${seat}: ${result.error}`);
    current = result.state;
  }
  return current;
}

export type CandidateSpec = "citizen" | "mafia" | number | "tie" | "none";

/** 산 사람 가운데 spec 이 가리키는 후보 좌석. 'tie'·'none' 은 후보가 없어 undefined. */
function candidateSeatOf(state: RoomState, spec: CandidateSpec): number | undefined {
  if (spec === "tie" || spec === "none") return undefined;
  if (typeof spec === "number") return spec;
  const seat = state.players.filter(isAlive).sort((a, b) => a.seat - b.seat).find((p) => p.role === (spec === "mafia" ? "mafia" : "citizen"))?.seat;
  if (seat === undefined) throw new Error(`no ${spec} to point at`);
  return seat;
}

/**
 * 낮 단계의 상태를 실제 지목·생사 투표 주입과 tick 으로 만든다.
 *  - 지목: candidate 'citizen' / 'mafia' 는 그 직업의 가장 낮은 seat, 숫자는 그 seat 를 최다 득표시킨다(나머지 산 사람이 모두 그 사람을 가리키고 그 사람은 다른 사람을 가리킨다).
 *    'tie' 는 seat 0 과 1 이 서로를 가리킨 1:1 동률, 'none' 은 아무도 안 가리킨 0표. 기본값은 'citizen'.
 *  - phase: defense(지목 공개 직후) · verdict(변론 마감 직후) · execution(만장일치로 처형, 변론자 탈락) 의 첫 순간. 후보가 없으면(tie·none) 지목 마감이 night 로 가서 닿을 수 없다 — 던진다.
 */
export function stateWithVerdict(
  n: number,
  seed: number,
  phase: "verdict" | "defense" | "execution",
  opts: { candidate?: CandidateSpec; lobby?: RoomState } = {},
): RoomState {
  const spec = opts.candidate ?? "citizen";
  let state = opts.lobby === undefined ? startedAt(n, seed, "nomination") : startedFrom(opts.lobby, seed, "nomination");
  const alive = state.players.filter(isAlive).sort((a, b) => a.seat - b.seat);
  let targetBySeat: Record<number, number> = {};
  if (spec === "tie") {
    targetBySeat[alive[0]!.seat] = alive[1]!.seat;
    targetBySeat[alive[1]!.seat] = alive[0]!.seat;
  } else if (spec !== "none") {
    targetBySeat = everyoneAt(state, candidateSeatOf(state, spec)!);
  }
  state = castPoints(state, targetBySeat);

  // 지목 공개 마감 → 최후 변론
  state = tick(state, state.phaseEndsAt!, seededRandInt(seed + 3));
  if (state.phase !== "defense") throw new Error(`expected defense, got ${state.phase}`);
  if (phase === "defense") return state;
  // 변론 마감 → 생사 투표
  state = tick(state, state.phaseEndsAt!, seededRandInt(seed + 3));
  if (state.phase !== "verdict") throw new Error(`expected verdict, got ${state.phase}`);
  if (phase === "verdict") return state;
  state = revealVerdict(state, unanimous(state, true));
  state = tick(state, state.phaseEndsAt!, seededRandInt(seed + 3));
  if (state.phase !== "execution") throw new Error(`expected execution, got ${state.phase}`);
  return state;
}

/**
 * 동점 결선(결정 0066-4) 앞머리 상태(step 0)를 실제 지목 주입과 tick 으로 만든다: 좌석 0 과 1 이 서로를 가리킨 1:1 최다 동점이라 후보는 [0, 1].
 * extraPoints 로 다른 사람의 지목을 더할 수 있다(최다가 정확히 둘로 남도록 호출한 쪽이 맞춘다).
 */
export function runoffStateOf(n: number, seed: number, extraPoints: Record<number, number> = {}): RoomState {
  const nominated = castPoints(startedAt(n, seed, "nomination"), { 0: 1, 1: 0, ...extraPoints });
  const state = tick(nominated, nominated.phaseEndsAt!, seededRandInt(seed + 5));
  if (state.phase !== "runoff") throw new Error(`expected runoff, got ${state.phase}`);
  return state;
}

/**
 * 결선을 실제 stepRunoff·castRunoffVote 로 걷는다(순수 도우미): 앞머리 → 투표 창에서 seat → 후보 좌석 표를 주입 → 결과(step 2)까지.
 * 돌려주는 상태는 결과 자리(step 2, tally 확정)다 — 다음 tick(phaseEndsAt) 이 집계한다. 거부되면 테스트 준비가 틀린 것이다.
 */
export function castRunoff(state: RoomState, voteBySeat: Record<number, number>): RoomState {
  if (state.phase !== "runoff" || state.runoff === undefined) throw new Error(`castRunoff: runoff 단계가 아니다(${state.phase})`);
  let s = state;
  /** 마감 시각에 한 걸음: 새 마감은 지난 마감 + 새 단계 길이(tick 의 사슬 규약). */
  const advance = (): void => {
    const at = s.phaseEndsAt;
    if (at === null) throw new Error("runoff has no deadline");
    const r = stepRunoff(s, at);
    if (!r.stay) throw new Error("runoff resolved before the result step");
    s = { ...r.state, phaseEndsAt: at + runoffStepMs(r.state) };
  };
  if (s.runoff!.step === 0) advance();
  for (const [seat, target] of Object.entries(voteBySeat)) {
    const result = castRunoffVote(s, seatToId(s, Number(seat)), target, s.phaseEndsAt! - 100);
    if (!result.ok) throw new Error(`castRunoffVote rejected seat ${seat}: ${result.error}`);
    s = result.state;
  }
  if (s.runoff!.step === 1) advance();
  return s;
}

/**
 * 마지막 3인 결전(09.1.1-06, 결정 0066-5)을 실제 stepShowdown·acceptLastWord·castShowdownPoint 로 걷는다(순수 도우미): 모이기 → 한마디 차례 셋 →
 * 동시 지목 창에서 seat → 대상 좌석을 주입 → 공개(i 4)까지. words[seat] 가 있으면 그 차례에 한마디를 확정하고, 없으면 시간 초과로 넘어간다.
 * 돌려주는 상태는 공개 자리(i 4, points 확정)다 — 다음 tick(phaseEndsAt) 이 집계한다(2표 이상이면 execution, 아니면 night). 거부되면 테스트 준비가 틀린 것이다.
 */
export function castShowdown(
  state: RoomState,
  script: { words?: Record<number, string>; points?: Record<number, number> } = {},
): RoomState {
  if (state.phase !== "showdown" || state.showdown === undefined) throw new Error(`castShowdown: showdown 단계가 아니다(${state.phase})`);
  let s = state;
  /** 마감 시각에 한 걸음: 새 마감은 지난 마감 + 새 단계 길이(tick 의 사슬 규약). */
  const advance = (): void => {
    const at = s.phaseEndsAt;
    if (at === null) throw new Error("showdown has no deadline");
    const r = stepShowdown(s, at);
    if (!r.stay) throw new Error("showdown resolved before the reveal");
    s = { ...r.state, phaseEndsAt: at + showdownStepMs(r.state) };
  };
  for (let guard = 0; s.showdown!.i < 4; guard += 1) {
    if (guard > 40) throw new Error("castShowdown: walk did not finish");
    const sd = s.showdown!;
    if (sd.i >= 0 && sd.i <= 2 && sd.doneAt === undefined) {
      const seat = sd.order[sd.i]!;
      const word = script.words?.[seat];
      if (word !== undefined) {
        const r = acceptLastWord(s, seatToId(s, seat), word, (sd.endsAt ?? 0) - SHOWDOWN_TURN_MS + 100);
        if (r.kind !== "ok") throw new Error(`acceptLastWord rejected seat ${seat}: ${r.kind}`);
        s = r.state;
        continue;
      }
    }
    if (sd.i === 3) {
      for (const [seat, target] of Object.entries(script.points ?? {})) {
        const r = castShowdownPoint(s, seatToId(s, Number(seat)), target, (sd.endsAt ?? 0) - SHOWDOWN_POINT_MS + 100);
        if (!r.ok) throw new Error(`castShowdownPoint rejected seat ${seat}: ${r.error}`);
        s = r.state;
      }
    }
    advance();
  }
  return s;
}

/** n 명 판에서 좌석 deadSeat 들이 죽은 마지막 3인 낮 시작 발표(산 사람이 정확히 셋이어야 한다). 실제 전이로 만든다. */
export function threeAliveAt(n: number, seed: number, deadSeats: number[]): RoomState {
  const s = startedAt(n, seed, "dayAnnounce");
  const dead: RoomState = { ...s, players: s.players.map((p) => (deadSeats.includes(p.seat) ? { ...p, alive: false } : p)) };
  if (dead.players.filter((p) => p.alive !== false).length !== 3) throw new Error("threeAliveAt: 산 사람이 셋이 아니다");
  return dead;
}
