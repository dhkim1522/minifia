// 서버 봇의 단계별 행동을 계획한다. 시각과 난수는 인자로 받고 입력 상태를 바꾸지 않는다.
// 방 DO는 예약된 행동을 사람과 같은 처리기로 실행한다. 단계가 바뀌면 지난 계획을 버리고
// 연결된 사람이 없으면 봇 전용 알람을 사용하지 않는다.
// 고정 봇 투표가 설정된 방은 예전 문구·대상·간격을 유지해 테스트 시나리오를 재현한다.
// 일반 봇은 공개 정보나 그 역할의 의사결정에 허용된 동료 정보만 읽는다.
import { isAlive } from "./alive";
import { BOT_KEYWORD_CLUES } from "./botClues";
import { soloBotClue, soloBotPointTarget, soloMafiaPressureTarget, useSoloBotStrategy } from "./botStrategy";
import { KEYWORD_MS, SHOWDOWN_TURN_MS } from "./phases";
import { verdictOpen, verdictVotersOf } from "./verdict";
import type { Player, RoomState } from "./room";
import { NOTE_FIRST_DAY } from "./postit";
import { LAST_WORD_CHIPS } from "./showdown";
import type { RandInt } from "./tick";

/** 대기실에서 새 서버 봇에게 붙일 완성된 닉네임 후보. */
export const BOT_NAMES: readonly string[] = [
  "콩떡", "찹쌀", "귤칩", "쫑긋",
  "딴청왕", "한입만", "낮잠중", "귤한쪽",
  "귤껍질범", "고개끄덕", "뒤늦은척", "기억안남",
  "회의는짧게", "눈치만백단", "아무튼한입", "졸다가들킴",
  "말아끼는중임", "딴소리전문가", "오늘도딴청중", "지각은한번만",
  "귤은죄가없어요", "나만빼고회의중", "목격한건간식뿐", "한밤중의귤도둑",
  "귓속말은작게해요", "사건보다간식먼저", "졸았지만듣고있음", "나만모르는회의록",
];

export { BOT_KEYWORD_CLUES } from "./botClues";

/** 단계 마감 이만큼 전보다 늦은 행동은 계획에서 버린다(마감 직전에 실행되어 거부되는 일을 줄인다). */
export const BOT_END_MARGIN_MS = 500;
/** 낮 토론: 첫 행동 2000 + [0, 10000) ms, 둘째는 그 뒤 8000 + [0, 18000) ms — 토론 40초(결정 0039)에서 둘째 행동 최대 37998ms 가 마감 − 500 안에 든다. 서버 채팅 제한(최소 간격 600ms·같은 문장 3초, D5)보다 넉넉하다. */
const DISCUSSION_FIRST_BASE_MS = 2_000;
const DISCUSSION_FIRST_SPAN_MS = 10_000;
const DISCUSSION_GAP_BASE_MS = 8_000;
const DISCUSSION_GAP_SPAN_MS = 18_000;
/** 혼자 연습에서 토론 뒤쪽을 채우는 말의 시작과 폭(결정 0144). 같은 봇의 앞말과 8초 넘게 떨어진다. 봇이 적을 때만 네 번째까지 말한다 */
const DISCUSSION_LATE_MS = [[46_000, 14_000], [68_000, 14_000]] as const;
const DISCUSSION_FEW_BOTS = 4;
/** 밤 pick: 1000 + [0, 5000) ms. */
const NIGHT_PICK_BASE_MS = 1_000;
const NIGHT_PICK_SPAN_MS = 5_000;
/** 마피아 밤 채팅: randInt(10) < 6 (60%) 이면 8000 + [0, 6000) ms 에 한 번. */
const NIGHT_CHAT_TENTHS = 6;
const NIGHT_CHAT_BASE_MS = 8_000;
const NIGHT_CHAT_SPAN_MS = 6_000;

/** 생사 투표: 근거가 없을 때 처형을 고를 확률(%). 바뀔 수 있는 기본값(결정 0036). */
export const EXEC_YES_PERCENT = 70;
/** 동시 지목 지연: 1200 + [0, 4000) ms (고르기 7.3초 안, 결정 0130-2). */
const POINT_BASE_MS = 1_200;
const POINT_SPAN_MS = 4_000;
/** 생사 투표 지연: 1000 + [0, 4000) ms (던지기 6.3초 안, 결정 0130-4). */
const VERDICT_BASE_MS = 1_000;
const VERDICT_SPAN_MS = 4_000;
/** 결선 투표 지연: 500 + [0, 2500) ms (투표 창 5초에서 마감 − 500 안, 결정 0066-4). */
export const RUNOFF_BOT_BASE_MS = 500;
export const RUNOFF_BOT_SPAN_MS = 2_500;
/** 마지막 3인 동시 지목 지연: 500 + [0, 2500) ms (지목 창 8초에서 마감 − 500 안, 결정 0066-5). */
export const SHOWDOWN_BOT_POINT_BASE_MS = 500;
export const SHOWDOWN_BOT_POINT_SPAN_MS = 2_500;
/** 최후 변론 지연(지목당한 봇): 2500 + [0, 4000) ms (단계 15초 안). */
const DEFENSE_SAY_BASE_MS = 2_500;
const DEFENSE_SAY_SPAN_MS = 4_000;

// ---- 봇 고정 문구(07-11, 가정 A2). 닉네임 8자 규칙과 무관하고, 모두 sanitizeChatText 를 그대로 통과하며 자소 100 이하다. ----
/** 낮 토론의 문구. 재현용 고정 투표는 이전 목록인 처음 여덟 줄을 쓴다. */
export const BOT_CHAT_LINES: readonly string[] = [
  "저 아니에요",
  "누가 수상해요?",
  "조용한 사람이 더 수상해요",
  "방금 그 말 좀 걸리는데요?",
  "믿어 주세요",
  "투표는 신중하게 가요",
  "다들 누구 의심해요?",
  "저 진짜 시민이에요",
  "처음에 했던 말부터 다시 생각해 봐요",
  "서로 말이 맞는지 들어 봐요",
  "아직 단서가 부족해요",
  "지금 나온 얘기부터 정리해요",
  "처음 말한 사람 얘기 더 듣고 싶어요",
  "어떤 이유로 그렇게 봤어요?",
  "말 바꾸는 사람을 잘 봐요",
  "한 사람씩 짧게 얘기해요",
];
const REPLAY_CHAT_COUNT = 8;

/** 밤에 산 마피아 봇이 고르는 문구(3개). */
export const BOT_NIGHT_LINES: readonly string[] = ["동의해요", "그 사람으로 가요", "다른 사람으로 해요"];
/** 지목당한 봇이 최후 변론에서 하는 말. 역할 이름을 대지 않는다. */
export const BOT_DEFENSE_LINES: readonly string[] = ["저 아니에요", "저는 시민이에요", "한 번만 믿어 주세요"];

/** 위 문구가 이번 판에 이미 나왔을 때 이어 쓰는 변론(혼자 연습, 결정 0138). */
export const BOT_DEFENSE_MORE: readonly string[] = [
  ...BOT_DEFENSE_LINES, "저를 보내면 마피아만 좋아해요", "제 단서를 다시 봐 주세요", "여기서 저를 고르면 후회해요", "저보다 더 수상한 사람이 있어요", "끝까지 지켜보면 알 거예요",
];

/** 1일차 토론에서 봇이 남기는 유언 문장(3개, 역할 단어 없음). 봇 seat % 길이 번째 줄을 쓴다 — 난수 없음. sanitizeChatText 를 그대로 통과하며 유언 상한 WILL_MAX_GRAPHEMES 이하다(결정 0061-18). */
export const BOT_WILL_LINES: readonly string[] = ["다들 끝까지 힘내요", "저를 믿어 주세요", "좋은 판이었어요"];
/** 1일차 토론 시작 이만큼 뒤에 산 봇이 유언을 쓴다(ms). */
export const BOT_WILL_AT_MS = 3_000;
/** 봇은 채팅 한 줄을 보내기 이만큼 전에 입력 중 신호를 켠다(ms, 09-24). 서버 typingRelay 의 켜짐 간격(1500ms)과 같다 — 같은 봇의 두 줄 사이(8000ms 이상)에는 항상 새로 중계된다. */
export const BOT_TYPING_LEAD_MS = 1_500;

/** 봇 행동 한 가지 — 사람 ClientMessage 의 같은 칸 이름을 쓴다(chat 은 본문 text 만, 단계 키는 실행할 때 서버 상태에서 만든다). */
export type BotAct =
  | { t: "chat"; text: string; discussionLine?: number }
  | { t: "pick"; target: number }
  // 이전에 저장된 계획 호환용. 현재 봇은 건너뛰기 동의에서 제외한다.
  | { t: "endDiscussion" }
  | { t: "point"; target: number }
  | { t: "verdict"; agree: boolean }
  | { t: "answer"; text: string }
  | { t: "suspect"; target: number }
  // 9페이즈(결정 0061-18): 유언 한 줄(방 DO 의 applyWill 본체). 난수 없음.
  | { t: "will"; text: string }
  // 9페이즈 보완(09-24, feedback-1): 채팅 줄 직전에 서버 안에서 입력 중 켜짐을 중계한다(방 DO 의 relayTyping 본체, 사람의 typing 메시지와 같은 길). 난수 없음, 꺼짐은 보내지 않는다.
  | { t: "typing" };
export interface BotStep {
  at: number;
  botId: string;
  act: BotAct;
}
/** key = 계획을 세운 단계("단계:마감"). 지금 단계 키와 다르면 낡은 계획이다. */
export interface BotPlan {
  key: string;
  steps: BotStep[];
}

export const isBot = (p: { isBot?: true }): boolean => p.isBot === true;
export const botCount = (state: RoomState): number => state.players.filter(isBot).length;

const bySeat = (a: Player, b: Player): number => a.seat - b.seat;
const hasConnectedHuman = (state: RoomState): boolean => state.players.some((p) => !isBot(p) && p.connected);
const replayVotes = (state: RoomState): boolean => state.testBotVote?.exec !== undefined || state.testBotVote?.pick !== undefined;

function activitySeed(state: RoomState): number {
  let hash = 2166136261;
  for (const digit of `${state.code}:${state.startedAt ?? state.createdAt}:${state.round ?? 1}:${state.day ?? 1}`) {
    hash = Math.imul(hash ^ digit.charCodeAt(0), 16777619);
  }
  return hash >>> 0;
}

/**
 * 마피아 봇이 밤에 고를 대상 seat(결정 0061-18). 산 마피아 봇이 아니면 undefined.
 * 후보는 산 비마피아 seat 오름차순이다. 이미 고른 마피아 동료가 있으면 그 선택을 따른다.
 * 혼자 플레이할 때 공개적으로 의심 표시를 붙인 상대를 먼저 고려한다. 그 외에는 방·판·일차에 따라 고르고, 고정 봇 투표에서는 첫 후보를 유지한다.
 * 난수를 부르지 않는다. 마피아 본인이 view 로도 받는 정보(동료 선택·생존·역할 구성)만 쓰고 경찰·의사의 선택은 읽지 않는다(결정 0024-6).
 */
export function botMafiaTarget(state: RoomState, bot: Player): number | undefined {
  if (!isAlive(bot) || bot.role !== "mafia") return undefined;
  const candidates = state.players.filter((p) => isAlive(p) && p.role !== "mafia").sort(bySeat).map((p) => p.seat);
  if (candidates.length === 0) return undefined;
  const followed = state.players
    .filter((p) => isAlive(p) && p.role === "mafia" && p.id !== bot.id && p.nightPick !== undefined && candidates.includes(p.nightPick))
    .map((p) => p.nightPick!);
  if (followed.length > 0) return Math.min(...followed);
  const pressured = useSoloBotStrategy(state) ? soloMafiaPressureTarget(state, bot, candidates) : undefined;
  return pressured ?? candidates[replayVotes(state) ? 0 : activitySeed(state) % candidates.length];
}

/**
 * 밤에 이 봇이 고를 대상 seat. 마피아는 botMafiaTarget(난수 없음, 결정 0061-18), 의사는 자신 포함 살아 있는 모두,
 * 경찰은 살아 있는 다른 사람을 고른다. 혼자 플레이할 때 경찰은 아직 조사하지 않은 대상을, 의사는 지난밤과 다른 사람을 우선한다.
 * 시민·탈락한 봇·후보 없음은 고르지 않는다.
 */
export function botNightTarget(state: RoomState, bot: Player, randInt: RandInt): number | undefined {
  if (!isAlive(bot) || bot.role === "citizen") return undefined;
  if (bot.role === "mafia") return botMafiaTarget(state, bot);
  const living = state.players.filter(isAlive).sort(bySeat);
  let candidates: Player[];
  if (bot.role === "doctor") candidates = living;
  else candidates = living.filter((p) => p.id !== bot.id);
  if (candidates.length === 0) return undefined;
  if (useSoloBotStrategy(state)) {
    if (bot.role === "police") {
      const unchecked = candidates.filter((p) => !bot.investigations?.some((row) => row.target === p.seat));
      if (unchecked.length > 0) {
        return soloBotPointTarget(state, bot, unchecked, randInt);
      }
    } else if (bot.role === "doctor" && bot.treatments?.at(-1) !== undefined) {
      const last = bot.treatments.at(-1)!.target;
      const alternatives = candidates.filter((p) => p.seat !== last);
      if (alternatives.length > 0) candidates = alternatives;
    }
  }
  return candidates[randInt(candidates.length)]!.seat;
}

/**
 * 처형 여부 투표에서 이 봇이 던질 값: 고정(fixed) yes 면 true, no 면 false 이고 randInt 를 부르지 않는다.
 * 고정이 없으면 randInt(100) < EXEC_YES_PERCENT 이면 찬성. 계획과 넘기기(botsVoteNow)가 같은 결정을 쓴다.
 */
export function botExecAgree(randInt: RandInt, fixed?: "yes" | "no"): boolean {
  if (fixed === "yes") return true;
  if (fixed === "no") return false;
  return randInt(100) < EXEC_YES_PERCENT;
}

/**
 * 생사 투표에서 이 봇이 던질 값. 고정 exec 가 먼저다. 아는 것이 있으면 그대로 던진다 —
 * 마피아는 동료를 살리고, 경찰은 자기가 조사한 결과를 따른다. 그 밖에는 확률(EXEC_YES_PERCENT)이다.
 * 계획과 넘기기(botsVoteNow)가 같은 결정을 쓴다.
 */
export function botVerdictAgree(state: RoomState, bot: Player, randInt: RandInt): boolean {
  const fixed = state.testBotVote?.exec;
  if (fixed === undefined && useSoloBotStrategy(state)) {
    const accused = state.players.find((p) => p.seat === state.verdict?.candidate);
    if (bot.role === "mafia" && accused?.role === "mafia") return false;
    const checked = bot.role === "police" ? bot.investigations?.find((row) => row.target === accused?.seat) : undefined;
    if (checked !== undefined) return checked.isMafia;
  }
  return botExecAgree(randInt, fixed);
}

/**
 * 지목에서 이 봇이 고를 대상 seat. 후보는 자신을 뺀 살아 있는 사람이다.
 * 혼자 플레이할 때 공개 단서와 자기만 아는 역할 기록을 써서 지목한다.
 * 탈락한 봇·후보 없음은 undefined(randInt 를 부르지 않는다).
 * 고정(pick, P-13): host 는 방장이 살아 있고 이 봇이 아니면 방장 seat, other 는 방장도 자기도 아닌 살아 있는 사람 중 가장 낮은 seat 이며 randInt 를 부르지 않는다.
 * 조건이 안 맞으면(방장 탈락·후보 없음) 위 무작위로 돌아가 기존과 같이 한 번 부른다.
 */
export function botPointTarget(
  state: RoomState,
  bot: Player,
  randInt: RandInt,
  pick?: "host" | "other",
): number | undefined {
  if (!isAlive(bot)) return undefined;
  const candidates = state.players.filter((p) => isAlive(p) && p.id !== bot.id).sort(bySeat);
  if (candidates.length === 0) return undefined;
  if (pick === "host") {
    const host = candidates.find((p) => p.id === state.hostId);
    if (host !== undefined) return host.seat;
  } else if (pick === "other") {
    const other = candidates.find((p) => p.id !== state.hostId);
    if (other !== undefined) return other.seat;
  }
  if (pick === undefined && useSoloBotStrategy(state)) {
    return soloBotPointTarget(state, bot, candidates, randInt);
  }
  return candidates[randInt(candidates.length)]!.seat;
}

/** 봇 계획이 필요한 단계(discussion·nomination·runoff·showdown·verdict·night·defense)의 키 "단계:마감". 그 밖은 null. */
export function botPlanKey(state: RoomState): string | null {
  if (state.phase === "keyword" && state.keyword !== undefined && !replayVotes(state)) return `keyword:${state.phaseEndsAt}`;
  const planned: readonly string[] = ["discussion", "nomination", "runoff", "showdown", "verdict", "night", "defense"];
  if (!planned.includes(state.phase)) return null;
  // 공개 구간에는 할 일이 없다 — 고르기·던지기 구간에만 계획을 세운다(결정 0130).
  if (state.phase === "nomination" && state.pointing?.step !== "pick") return null;
  if (state.phase === "verdict" && !verdictOpen(state)) return null;
  return `${state.phase}:${state.phaseEndsAt}`;
}

/**
 * 결선에서 이 봇이 던질 후보 seat(09.1.1-05, 결정 0066-4). 계획(runoffPointSteps)과 넘기기(finishRunoff)가 같은 결정을 쓴다.
 * 고정 pick(P-13)이 host 면 방장인 후보, other 면 방장이 아닌 후보 중 낮은 좌석 — 해당하는 후보가 없으면 무작위로 돌아간다(randInt(2) 번째 후보, 역할을 보지 않는다).
 * 결선이 아니거나 후보인 봇·탈락한 봇은 undefined(randInt 를 부르지 않는다). 고정 값이 있으면 randInt 를 부르지 않는다.
 */
export function botRunoffTarget(state: RoomState, bot: Player, randInt: RandInt): number | undefined {
  const runoff = state.runoff;
  if (state.phase !== "runoff" || runoff === undefined) return undefined;
  if (!isAlive(bot) || runoff.cand.includes(bot.seat)) return undefined;
  const pick = state.testBotVote?.pick;
  const hostSeat = state.players.find((p) => p.id === state.hostId)?.seat;
  let target: number | undefined;
  if (pick === "host") target = runoff.cand.find((seat) => seat === hostSeat);
  else if (pick === "other") target = runoff.cand.find((seat) => seat !== hostSeat);
  else if (useSoloBotStrategy(state)) {
    const candidates = state.players.filter((p) => isAlive(p) && runoff.cand.includes(p.seat)).sort(bySeat);
    target = soloBotPointTarget(state, bot, candidates, randInt);
  }
  return target ?? runoff.cand[randInt(2)]!;
}

/**
 * 결선 투표 계획(09.1.1-05, 결정 0066-4): 투표 창(step 1)에서 후보가 아닌 산 봇 하나가 후보 둘 중 하나에게 point 한 번.
 * 대상은 botRunoffTarget, 지연은 RUNOFF_BOT_BASE_MS + randInt(RUNOFF_BOT_SPAN_MS). 실행은 사람과 같은 applyPoint → 결선 투표 본체를 지난다.
 */
function runoffPointSteps(state: RoomState, bot: Player, now: number, randInt: RandInt): BotStep[] {
  if (state.runoff?.step !== 1) return [];
  const target = botRunoffTarget(state, bot, randInt);
  if (target === undefined) return [];
  return [{ at: now + RUNOFF_BOT_BASE_MS + randInt(RUNOFF_BOT_SPAN_MS), botId: bot.id, act: { t: "point", target } }];
}

/**
 * 마지막 3인 결전 계획(09.1.1-07, 결정 0066-5).
 *   한마디 차례(i 0..2): 차례 주인이 이 봇이고 미확정이면 차례 시작 시각에 chat 한 줄(LAST_WORD_CHIPS[randInt(4)]). 사람 차례·확정 뒤 사이·모이는 중은 빈 배열.
 *   동시 지목(i 3): 자기를 뺀 산 사람 하나(botPointTarget — 고정 pick 포함)에게 SHOWDOWN_BOT_POINT_BASE_MS + randInt(SPAN) 뒤 point 한 번. 공개(i 4)는 빈 배열.
 * 탈락한 봇은 빈 배열이고 randInt 를 부르지 않는다. 연결 상태·역할은 읽지 않는다.
 */
function showdownSteps(state: RoomState, bot: Player, now: number, randInt: RandInt): BotStep[] {
  const sd = state.showdown;
  if (state.phase !== "showdown" || sd === undefined || !isAlive(bot)) return [];
  if (sd.i >= 0 && sd.i <= 2) {
    if (sd.doneAt !== undefined || sd.endsAt === undefined || sd.order[sd.i] !== bot.seat) return [];
    return [{ at: sd.endsAt - SHOWDOWN_TURN_MS, botId: bot.id, act: { t: "chat", text: LAST_WORD_CHIPS[randInt(LAST_WORD_CHIPS.length)]! } }];
  }
  if (sd.i === 3) {
    const target = botPointTarget(state, bot, randInt, state.testBotVote?.pick);
    if (target === undefined) return [];
    return [{ at: now + SHOWDOWN_BOT_POINT_BASE_MS + randInt(SHOWDOWN_BOT_POINT_SPAN_MS), botId: bot.id, act: { t: "point", target } }];
  }
  return [];
}

function planFor(state: RoomState, bot: Player, now: number, randInt: RandInt): BotStep[] {
  const steps: BotStep[] = [];
  const add = (at: number, act: BotAct): void => {
    steps.push({ at, botId: bot.id, act });
  };
  // 채팅 한 줄: 바로 앞에 같은 봇의 typing 단계를 둔다(09-24). planBotSteps 가 짝(typing 바로 다음 chat)이 버려지면 typing 도 버린다.
  const addChat = (at: number, text: string, discussionLine?: number): void => {
    add(Math.max(now, at - BOT_TYPING_LEAD_MS), { t: "typing" });
    add(at, { t: "chat", text, ...(discussionLine === undefined ? {} : { discussionLine }) });
  };
  const solo = useSoloBotStrategy(state);
  if (state.phase === "keyword" && state.keyword !== undefined && state.phaseEndsAt !== null && !replayVotes(state)) {
    const lines = BOT_KEYWORD_CLUES[state.keyword.genre];
    if (Array.isArray(lines) && lines.length > 0 && !state.answerSubmits?.some((row) => row.seat === bot.seat)) {
      const early = state.earlyFrom;
      const end = early?.phase === "keyword" && early.day === (state.day ?? 0) ? early.endsAt : state.phaseEndsAt;
      const seed = activitySeed(state);
      const fallback = lines[(seed + bot.seat) % lines.length]!;
      const text = solo ? soloBotClue(state, bot, seed, fallback) : fallback;
      // 사람이 바로 제출해도 같은 1.5초 유예 안에서 봇 답을 받을 수 있다.
      add(Math.max(now, end - KEYWORD_MS) + 150 + randInt(750) + bot.seat * 45, { t: "answer", text });
    }
  } else if (state.phase === "discussion") {
    const replay = replayVotes(state);
    const size = replay ? REPLAY_CHAT_COUNT : BOT_CHAT_LINES.length;
    const first = now + DISCUSSION_FIRST_BASE_MS + randInt(DISCUSSION_FIRST_SPAN_MS);
    const firstLine = randInt(size);
    addChat(first, BOT_CHAT_LINES[firstLine]!, solo ? 0 : undefined);
    const second = first + DISCUSSION_GAP_BASE_MS + randInt(DISCUSSION_GAP_SPAN_MS);
    const nextLine = randInt(replay ? size : size - 1);
    addChat(second, BOT_CHAT_LINES[!replay && nextLine >= firstLine ? nextLine + 1 : nextLine]!, solo ? 1 : undefined);
    if (!replay && (state.map ?? "bar") === "bar" && (state.day ?? 1) >= NOTE_FIRST_DAY) {
      const day = state.day ?? 1;
      if (!state.notes?.some((note) => note.n === day && note.from === bot.seat) && (activitySeed(state) + bot.seat) % 3 !== 0) {
        const target = botPointTarget(state, bot, randInt);
        if (target !== undefined) add(first + 1_500 + randInt(5_000), { t: "suspect", target });
      }
    }
    if (solo) {
      const few = state.players.filter((p) => p.isBot === true && isAlive(p)).length <= DISCUSSION_FEW_BOTS;
      DISCUSSION_LATE_MS.slice(0, few ? 2 : 1).forEach(([base, span], i) => {
        addChat(now + base + randInt(span), BOT_CHAT_LINES[randInt(BOT_CHAT_LINES.length)]!, i + 2);
      });
    }
    // 유언(09-12): 1일차에만 한 번, 고정 문장.
    if ((state.day ?? 1) === 1) add(now + BOT_WILL_AT_MS, { t: "will", text: BOT_WILL_LINES[bot.seat % BOT_WILL_LINES.length]! });
  } else if (state.phase === "nomination") {
    // 동시 지목(결정 0130-2): 산 봇마다 한 번. 다른 사람이 무엇을 골랐는지는 읽지 않는다.
    const target = botPointTarget(state, bot, randInt, state.testBotVote?.pick);
    if (target !== undefined) add(now + POINT_BASE_MS + randInt(POINT_SPAN_MS), { t: "point", target });
  } else if (state.phase === "runoff") {
    steps.push(...runoffPointSteps(state, bot, now, randInt));
  } else if (state.phase === "showdown") {
    steps.push(...showdownSteps(state, bot, now, randInt));
  } else if (state.phase === "verdict") {
    // 생사 투표(결정 0130-4): 변론자를 뺀 산 봇이 한 번씩 던진다. 고정 exec(yes·no)를 먼저 따른다.
    if (!verdictVotersOf(state).some((p) => p.id === bot.id)) return steps;
    const agree = botVerdictAgree(state, bot, randInt);
    add(now + VERDICT_BASE_MS + randInt(VERDICT_SPAN_MS), { t: "verdict", agree });
  } else if (state.phase === "night") {
    const target = botNightTarget(state, bot, randInt);
    if (target !== undefined) add(now + NIGHT_PICK_BASE_MS + randInt(NIGHT_PICK_SPAN_MS), { t: "pick", target });
    if (bot.role === "mafia" && randInt(10) < NIGHT_CHAT_TENTHS) {
      const at = now + NIGHT_CHAT_BASE_MS + randInt(NIGHT_CHAT_SPAN_MS);
      addChat(at, BOT_NIGHT_LINES[randInt(BOT_NIGHT_LINES.length)]!);
    }
  } else if (state.phase === "defense") {
    // 최후 변론(결정 0130-3): 지목당한 봇만 채팅으로 한마디 한다.
    if (state.verdict?.candidate === bot.seat) {
      const text = BOT_DEFENSE_LINES[randInt(BOT_DEFENSE_LINES.length)]!;
      addChat(now + DEFENSE_SAY_BASE_MS + randInt(DEFENSE_SAY_SPAN_MS), text);
    }
  }
  return steps;
}

/**
 * 지금 단계에서 살아 있는 봇들의 행동 계획(at 오름차순, 같으면 원래 순서). 사람이 한 명도 연결되어 있지 않으면 빈 배열 —
 * 버려진 테스트 방이 봇 알람으로 계속 깨지 않게 한다. 봇은 seat 오름차순으로, 봇마다 위 순서로 randInt 를 부른다.
 */
export function planBotSteps(state: RoomState, now: number, randInt: RandInt): BotStep[] {
  if (!hasConnectedHuman(state)) return [];
  if (state.phaseEndsAt === null) return [];
  const limit = state.phaseEndsAt - BOT_END_MARGIN_MS;
  const startsAt = Math.max(now, state.phaseStartsAt ?? now);
  const all: BotStep[] = [];
  for (const bot of state.players.filter((p) => isBot(p) && isAlive(p)).sort(bySeat)) {
    const planned = planFor(state, bot, startsAt, randInt);
    planned.forEach((step, i) => {
      if (step.at >= limit) return;
      // typing 은 바로 다음 단계(짝 chat)가 마감 여유 안일 때만 남긴다(09-24).
      if (step.act.t === "typing" && !(planned[i + 1] !== undefined && planned[i + 1]!.act.t === "chat" && planned[i + 1]!.at < limit)) return;
      all.push(step);
    });
  }
  return all
    .map((step, index) => ({ step, index }))
    .sort((a, b) => a.step.at - b.step.at || a.index - b.index)
    .map((entry) => entry.step);
}

/** botPlan 키만 뺀 상태. 키가 없으면 입력 그대로. */
function withoutPlan(state: RoomState): RoomState {
  if (!Object.hasOwn(state, "botPlan")) return state;
  const { botPlan: _dropped, ...rest } = state;
  return rest;
}

/**
 * 봇·연결된 사람이 없거나 계획이 필요 없는 단계면 botPlan 을 뺀다.
 * 저장된 키가 지금 키와 같으면 입력 그대로, 다르면 새 계획을 세운 새 상태.
 */
export function syncBotPlan(state: RoomState, now: number, randInt: RandInt): RoomState {
  if (botCount(state) === 0 || !hasConnectedHuman(state)) return withoutPlan(state);
  const key = botPlanKey(state);
  if (key === null) return withoutPlan(state);
  if (state.botPlan?.key === key) return state;
  return { ...state, botPlan: { key, steps: planBotSteps(state, now, randInt) } };
}

/** 때가 된(at ≤ now) 행동을 순서대로 꺼내고 나머지만 남긴 새 상태. 낡은 계획이거나 꺼낼 것이 없으면 입력 그대로. */
export function takeDueBotSteps(state: RoomState, now: number): { state: RoomState; due: BotStep[] } {
  if (!hasConnectedHuman(state)) return { state, due: [] };
  const plan = state.botPlan;
  const key = botPlanKey(state);
  if (!plan || key === null || plan.key !== key) return { state, due: [] };
  const due = plan.steps.filter((s) => s.at <= now);
  if (due.length === 0) return { state, due: [] };
  return { state: { ...state, botPlan: { key, steps: plan.steps.filter((s) => s.at > now) } }, due };
}

/** 남은 첫 봇 행동 시각. 계획이 없거나 낡았거나 비었으면 null. */
export function botWakeAt(state: RoomState): number | null {
  if (!hasConnectedHuman(state)) return null;
  const plan = state.botPlan;
  if (!plan || plan.key !== botPlanKey(state)) return null;
  return plan.steps[0]?.at ?? null;
}
