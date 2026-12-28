import { isAlive } from "./alive";
import { BOT_EXTRA_CLUES, BOT_KEYWORD_CLUES, guessedBotClue, specificBotClue } from "./botClues";
import { answerOpenOf, knowsKeyword, keywordAnswerBlocked } from "./keywordAnswer";
import { activeNotes } from "./postit";
import type { Player, RoomState } from "./room";
import type { RandInt } from "./tick";

// 사이에 방이 잠들어도 같은 판·좌석은 같은 성향을 유지한다. 다시 하기에서 한 칸씩 바뀐다.
const TEMPERAMENTS = ["evidence", "consensus", "bold"] as const;
type Temperament = typeof TEMPERAMENTS[number];

export function botTemperament(state: RoomState, bot: Player): Temperament {
  return TEMPERAMENTS[(bot.seat + (state.round ?? 1) + Number(state.code)) % TEMPERAMENTS.length] ?? "evidence";
}

export function useSoloBotStrategy(state: RoomState): boolean {
  return state.testBotVote?.exec === undefined && state.testBotVote?.pick === undefined
    && state.players.filter((player) => !player.isBot).length === 1;
}

/** 혼자 연습의 봇 단서. 다른 봇이 쓴 말은 피해, 한 판에서 같은 단서가 두 번 나오지 않는다(결정 0144). */
export function soloBotClue(state: RoomState, bot: Player, index: number, fallback: string): string {
  const keyword = state.keyword;
  if (keyword === undefined) return fallback;
  const broad = BOT_KEYWORD_CLUES[keyword.genre] ?? [];
  const extra = BOT_EXTRA_CLUES[keyword.genre] ?? [];
  const used = new Set<string>();
  // 제시어를 모르는 봇이 먼저 고른다. 아는 봇의 말을 피하면 모르는 봇의 답에 정답이 비친다.
  const order = state.players.filter((p) => p.isBot === true)
    .map((p) => ({ each: p, informed: knowsKeyword(state, p) }))
    .sort((a, b) => Number(a.informed) - Number(b.informed) || a.each.seat - b.each.seat);
  for (const { each, informed } of order) {
    // 추측이 막연한 답에 그치는 판도 있고, 다른 제시어의 특징을 떠올리는 판도 있다.
    const special = informed
      ? [...[0, 1].map((n) => specificBotClue(keyword.genre, keyword.word, each.seat + (state.round ?? 1) + n)),
        ...extra.map((_, n) => extra[(index + each.seat + n) % extra.length])]
      : [(index + each.seat) % 3 === 0 ? undefined : guessedBotClue(keyword.genre, index + each.seat)];
    // 남은 말이 없으면 주제에 두루 맞는 말 가운데 안 나온 것을 쓴다.
    const lines = [...special, ...broad.map((_, n) => broad[(index + each.seat + n) % broad.length])];
    const mine = lines.find((line): line is string => line !== undefined && !used.has(line) && !(informed && keywordAnswerBlocked(state, line))) ?? fallback;
    if (each.id === bot.id) return mine;
    used.add(mine);
  }
  return fallback;
}

interface PublicEvidence {
  answer?: string | null;
  marks: number;
  accusedMe: boolean;
  vague: boolean;
  /** 정체가 밝혀진 사람에게 붙였던 의심 표시: 마피아를 의심했으면 −1, 시민을 의심했으면 +1 의 합. */
  exposed: number;
}

function publicEvidence(state: RoomState, bot: Player, target: number): PublicEvidence {
  const answer = answerOpenOf(state) ? state.keywordAnswers?.find((row) => row.seat === target)?.text : undefined;
  const marks = activeNotes(state);
  const broadClues = BOT_KEYWORD_CLUES[state.keyword?.genre ?? ""] ?? [];
  const vague = answer != null && (answer.length <= 4 || broadClues.includes(answer));
  // 처형으로 정체가 밝혀진 사람(결정 0130-5)은 모두가 아는 사실이다. 그 사람을 의심했던 표시로 표시한 사람을 다시 본다.
  const exposed = (state.notes ?? []).filter((row) => row.from === target).reduce((sum, row) => {
    const known = state.players.find((p) => p.seat === row.to)?.wasMafia;
    return known === undefined ? sum : sum + (known ? -1 : 1);
  }, 0);
  return {
    ...(answer === undefined ? {} : { answer }),
    marks: marks.filter((row) => row.from !== bot.seat && row.to === target).length,
    accusedMe: marks.some((row) => row.from === target && row.to === bot.seat),
    vague,
    exposed,
  };
}

function suspicion(evidence: PublicEvidence, style: Temperament, day: number): number {
  const clue = evidence.answer === null ? 3 : evidence.vague ? 2 : 0;
  const clueScore = clue * (day === 1 && style === "evidence" ? 2 : 1);
  const marks = Math.min(evidence.marks, 2);
  return clueScore + marks * (style === "consensus" ? 4 : 2)
    + evidence.exposed * 3
    + (evidence.accusedMe && style === "bold" ? 3 : 0);
}

export function soloBotPointTarget(
  state: RoomState,
  bot: Player,
  candidates: readonly Player[],
  randInt: RandInt,
): number | undefined {
  const style = botTemperament(state, bot);
  const scores = candidates.map((candidate) => {
    const evidence = publicEvidence(state, bot, candidate.seat);
    let score = suspicion(evidence, style, state.day ?? 1);
    if (bot.role === "police") {
      const investigation = bot.investigations?.find((row) => row.target === candidate.seat);
      if (investigation !== undefined) score += investigation.isMafia ? 12 : -6;
    } else if (bot.role === "mafia" && candidate.role === "mafia") {
      score -= 6;
    }
    return { target: candidate.seat, score };
  });
  const max = Math.max(...scores.map(({ score }) => score));
  // 근거가 같은 후보 사이에서만 선택이 달라진다.
  const plausible = scores.filter(({ score }) => score === max);
  return plausible.length > 0 ? plausible[randInt(plausible.length)]?.target : undefined;
}

/** 토론 문장 틀. {n} 은 "닉네임님", {a} 는 그 사람의 단서다. 상황마다 여러 개를 두어 한 판에서 같은 말이 되풀이되지 않게 한다(결정 0138). */
const DISCUSSION_LINES = {
  marked: {
    evidence: ["{n} 쪽에 표시는 있는데, 근거도 들어보고 싶어요.", "{n}한테 의심 표시를 붙인 이유가 궁금해요."],
    consensus: ["{n} 쪽에 의심 표시가 붙었네요. 이유가 뭐예요?", "{n}한테 표시가 모이네요. 다들 같은 생각이에요?"],
    bold: ["저는 {n}부터 좀 더 볼게요.", "{n}, 표시 받은 김에 해명 한번 해 주세요."],
    any: ["{n}은 의심받는 이유가 뭐라고 생각해요?", "{n}한테 붙은 표시, 저도 좀 신경 쓰여요.", "표시만 보고 {n}을 고르기엔 아직 일러요.", "{n} 얘기부터 듣고 정하면 어때요?"],
  },
  missing: {
    evidence: ["{n}은 단서를 못 냈네요. 주제에서 뭐가 떠올랐어요?"],
    consensus: ["{n} 단서가 비어 있어요. 다들 어떻게 봐요?"],
    bold: ["단서를 안 낸 {n}이 제일 걸려요."],
    any: ["{n}, 단서를 못 쓴 이유가 있어요?", "{n}은 지금이라도 한마디 해 주세요.", "{n}은 시간이 모자랐던 거예요?"],
  },
  vague: {
    evidence: ["‘{a}’는 여러 곳에 맞는 말 같아요. {n}, 하나만 더 짚어 줄래요?"],
    consensus: ["{n} 단서가 넓게 들려요. 저만 그래요?"],
    bold: ["‘{a}’만으로는 {n}을 못 믿겠어요."],
    any: ["{n} 얘기를 조금 더 들어봐요.", "{n} 단서는 애매해도 제시어를 못 본 시민일 수 있어요.", "‘{a}’라고 쓴 이유가 뭐예요, {n}?", "{n}은 일부러 넓게 쓴 거예요?"],
  },
  clear: {
    evidence: ["‘{a}’라고 한 {n}, 조금만 더 설명해 줄래요?", "단서만 보고 판단하기 어려워요. {n} 의견은 어때요?"],
    consensus: ["{n} 단서는 저랑 비슷한 걸 떠올린 것 같아요.", "{n}은 누가 제일 걸려요?"],
    bold: ["‘{a}’, 너무 딱 맞아서 오히려 수상해요. {n}, 맞죠?", "{n}, 지금 의심 가는 사람 한 명만 골라 봐요."],
    any: ["{n} 단서를 보고 뭔가 떠올랐어요. 다른 분들은요?", "‘{a}’는 누구 단서를 보고 쓴 거예요, {n}?", "{n}은 다른 사람 단서 중에 뭐가 이상했어요?", "{n} 말도 한번 들어 보고 싶어요."],
  },
  general: ["{n}은 오늘 누구를 보고 있어요?", "{n}, 생각이 바뀐 사람 있어요?", "저는 아직 {n}을 잘 모르겠어요.", "{n}이 조용해서 조금 궁금해요.", "{n} 의견까지 듣고 고를래요.", "{n}은 어제랑 말이 같은지 볼게요.", "{n} 쪽은 조금 더 지켜볼래요.", "{n}, 믿어도 되는 사람은 누구 같아요?", "{n}이 누구를 지목할지 궁금해요.", "{n} 표정이 좀 달라진 것 같은데요?", "{n}, 저를 의심하면 이유를 말해 줘요.", "{n}이랑 저랑 생각이 다른 것 같아요.", "{n}은 아까부터 누구 편이에요?", "지목 전에 {n} 말을 한 번 더 들어요."],
} as const;

/** 틀의 고정된 글이 모두 들어 있는 말이 이미 나왔으면 쓴 틀이다. 이름과 단서만 바꾼 문장도 같은 말로 본다. */
function lineSaid(line: string, said: readonly string[]): boolean {
  const parts = line.split(/\{[na]\}/).map((part) => part.trim()).filter((part) => part !== "");
  return said.some((text) => parts.every((part) => text.includes(part)));
}

/** 정해 둔 문장이 이번 판에 이미 나왔으면 목록에서 아직 안 나온 다음 문장을 고른다. 다 나왔으면 그대로 쓴다. */
export function freshBotLine(line: string, lines: readonly string[], said: readonly string[]): string {
  if (!lineSaid(line, said)) return line;
  const from = lines.indexOf(line) + 1;
  return lines.map((_, i) => lines[(from + i) % lines.length]!).find((next) => !lineSaid(next, said)) ?? line;
}

/** said 는 이번 판에 나온 공개 채팅이다. 상황에 맞는 새 문장이 없으면 undefined. */
export function soloBotDiscussion(
  state: RoomState,
  bot: Player,
  message: number,
  said: readonly string[] = [],
): string | undefined {
  const style = botTemperament(state, bot);
  const candidates = state.players.filter((p) => isAlive(p) && p.seat !== bot.seat && !(bot.role === "mafia" && p.role === "mafia"))
    .map((p) => ({ p, evidence: publicEvidence(state, bot, p.seat) }));
  const ranked = candidates.sort((a, b) => suspicion(b.evidence, style, state.day ?? 1) - suspicion(a.evidence, style, state.day ?? 1));
  // 한 사람 얘기만 이어지지 않게, 세 번 불린 사람 다음에는 덜 불린 사람 얘기를 꺼낸다. 모두 세 번 넘게 불렸으면 가장 덜 불린 사람이다.
  const called = ({ p }: (typeof ranked)[number]) => said.filter((text) => text.includes(`${p.nickname}님`)).length;
  const fewest = Math.min(...ranked.map(called));
  const best = ranked.find((row) => called(row) < 3) ?? ranked.find((row) => called(row) === fewest);
  if (best === undefined) return undefined;
  const high = suspicion(best.evidence, style, state.day ?? 1);
  const tied = ranked.filter(({ evidence }) => suspicion(evidence, style, state.day ?? 1) === high);
  const chosen = fewest >= 3 ? best : tied[(bot.seat + message + (state.round ?? 1)) % tied.length];
  if (chosen === undefined) return undefined;

  const { p, evidence } = chosen;
  const answer = evidence.answer;
  const situation = evidence.marks > 0 && (message >= 1 || (state.day ?? 1) > 1) ? "marked"
    : answer === undefined ? undefined : answer === null ? "missing" : evidence.vague ? "vague" : "clear";
  if (situation === undefined) return undefined;
  const lines = DISCUSSION_LINES[situation];
  // 성향이 드러나는 말을 먼저 쓰고, 좌석마다 다른 문장에서 시작한다.
  const turn = (rows: readonly string[]) => rows.map((_, i) => rows[(bot.seat + message + i) % rows.length]!);
  const line = [...turn(lines[style]), ...turn(lines.any), ...turn(DISCUSSION_LINES.general)]
    .find((row) => !lineSaid(row, said) && ((state.day ?? 1) > 1 || !row.includes("어제")));
  // 인용한 단서 뒤의 은·는은 단서의 받침에 맞춘다
  const last = (answer ?? "").replace(/[^가-힣]+$/u, "").at(-1);
  const topic = last !== undefined && (last.charCodeAt(0) - 0xac00) % 28 > 0 ? "은" : "는";
  return line?.replace("{a}’는", `{a}’${topic}`).replace(/\{([na])\}/g, (_, key: string) => key === "n" ? `${p.nickname}님` : answer ?? "");
}

export function soloMafiaPressureTarget(state: RoomState, bot: Player, candidates: readonly number[]): number | undefined {
  // 낮에 남은 공개 의심 표시만 본다. 낮이 끝나면 개인 지목은 이미 지워져 있다.
  const pressuring = activeNotes(state).filter(({ from, to }) => to === bot.seat && candidates.includes(from));
  return pressuring.at(-1)?.from;
}
