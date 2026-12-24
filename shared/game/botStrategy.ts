import { ANSWER_MAX_GRAPHEMES } from "./answerRules";
import { isAlive } from "./alive";
import { BOT_KEYWORD_CLUES, guessedBotClue, specificBotClue } from "./botClues";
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

export function soloBotClue(state: RoomState, bot: Player, index: number, fallback: string): string {
  const keyword = state.keyword;
  if (keyword === undefined) return fallback;
  const informed = knowsKeyword(state, bot);
  // 추측이 막연한 답에 그치는 판도 있고, 다른 제시어의 특징을 떠올리는 판도 있다.
  const clue = informed
    ? specificBotClue(keyword.genre, keyword.word, bot.seat + (state.round ?? 1))
    : (index + bot.seat) % 3 === 0 ? undefined : guessedBotClue(keyword.genre, index + bot.seat);
  if (clue === undefined) return fallback;

  // 같은 특징을 떠올린 봇도 글자 수 제한 안에서 다르게 말한다.
  const suffix = ["", ".", "!", "?", "…", "~", "♪", "·"][bot.seat] ?? "";
  const styled = clue.length + suffix.length <= ANSWER_MAX_GRAPHEMES ? clue + suffix : clue;
  return informed && keywordAnswerBlocked(state, styled) ? fallback : styled;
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

export function soloBotDiscussion(
  state: RoomState,
  bot: Player,
  message: 0 | 1,
): string | undefined {
  const style = botTemperament(state, bot);
  const candidates = state.players.filter((p) => isAlive(p) && p.seat !== bot.seat && !(bot.role === "mafia" && p.role === "mafia"))
    .map((p) => ({ p, evidence: publicEvidence(state, bot, p.seat) }));
  const ranked = candidates.sort((a, b) => suspicion(b.evidence, style, state.day ?? 1) - suspicion(a.evidence, style, state.day ?? 1));
  const best = ranked[0];
  if (best === undefined) return undefined;
  const high = suspicion(best.evidence, style, state.day ?? 1);
  const tied = ranked.filter(({ evidence }) => suspicion(evidence, style, state.day ?? 1) === high);
  const chosen = tied[(bot.seat + message + (state.round ?? 1)) % tied.length];
  if (chosen === undefined) return undefined;

  const { p, evidence } = chosen;
  const name = p.nickname + "님";
  if (message === 1 && evidence.marks > 0) {
    return style === "consensus" ? name + " 쪽에 의심 표시가 붙었네요. 이유가 뭐예요?"
      : style === "bold" ? "저는 " + name + "부터 좀 더 볼게요."
      : name + " 쪽에 표시는 있는데, 근거도 들어보고 싶어요.";
  }
  if ((state.day ?? 1) > 1 && evidence.marks > 0) {
    return name + "한테 의심 표시를 붙인 이유가 궁금해요.";
  }
  if (message === 1 && evidence.answer !== undefined) {
    if (evidence.answer === null || evidence.vague) {
      return style === "bold" ? name + " 얘기를 조금 더 들어봐요."
        : "답이 애매해도 제시어를 못 본 시민일 수 있어요.";
    }
    return "답만 보고 판단하기 어려워요. " + name + " 의견은 어때요?";
  }
  if (evidence.answer === null) return name + "은 단서를 못 냈네요. 장르에서 뭐가 떠올랐어요?";
  if (evidence.answer !== undefined) {
    return "‘" + evidence.answer + "’라고 한 " + name + ", 조금만 더 설명해 줄래요?";
  }
  return undefined;
}

export function soloMafiaPressureTarget(state: RoomState, bot: Player, candidates: readonly number[]): number | undefined {
  // 낮에 남은 공개 의심 표시만 본다. 낮이 끝나면 개인 지목은 이미 지워져 있다.
  const pressuring = activeNotes(state).filter(({ from, to }) => to === bot.seat && candidates.includes(from));
  return pressuring.at(-1)?.from;
}
