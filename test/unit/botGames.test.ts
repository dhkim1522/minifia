import { describe, expect, it } from "vitest";
import { botMafiaTarget, botNightTarget, botPointTarget, botVerdictAgree, botWakeAt, isBot, syncBotPlan, takeDueBotSteps } from "../../shared/game/bots";
import type { BotAct } from "../../shared/game/bots";
import { submitAnswer } from "../../shared/game/keywordAnswer";
import { pickKeyword } from "../../shared/game/keywords";
import { completeNight, pickTarget } from "../../shared/game/night";
import { castPoint } from "../../shared/game/nomination";
import { stickNote } from "../../shared/game/postit";
import { attachConnection, createRoomState, startGame } from "../../shared/game/room";
import type { RoomState } from "../../shared/game/room";
import { setBotCount } from "../../shared/game/testTools";
import { nextWakeAt, tick } from "../../shared/game/tick";
import { castVerdict } from "../../shared/game/verdict";
import { seededRandInt } from "../helpers/seededRandom";

// 봇 판을 서버 규칙만으로 끝까지 돌린다(소켓·저장 없음). 4~8인 판이 모두 결과까지 가고, 새 낮 순서(결정 0130)의 갈래를 다 지나는지 본다.
// 사람 자리 하나는 봇과 같은 판단 함수로 행동한다 — 봇끼리만 있는 방은 서버가 봇을 움직이지 않는다.
// 인원별 승률을 보려면: BOT_GAMES=2000 npx vitest run test/unit/botGames.test.ts (표는 참고 값이고 규칙을 바꾸는 근거가 아니다)

const GAMES = Number(process.env.BOT_GAMES ?? 40);
const START = 1_800_000_000_000;
type RandInt = (n: number) => number;
type Applied = { ok: true; state: RoomState } | { ok: false; error: unknown };

const unwrap = (state: RoomState, r: Applied): RoomState => (r.ok ? r.state : state);

function apply(state: RoomState, id: string, act: BotAct, now: number): RoomState {
  const me = state.players.find((p) => p.id === id);
  switch (act.t) {
    case "pick": {
      const target = me?.role === "mafia" ? (botMafiaTarget(state, me) ?? act.target) : act.target;
      return unwrap(state, pickTarget(state, id, target));
    }
    case "point": return unwrap(state, castPoint(state, id, act.target));
    case "verdict": return unwrap(state, castVerdict(state, id, act.agree));
    case "answer": return unwrap(state, submitAnswer(state, id, act.text, true, "bot"));
    case "suspect": return unwrap(state, stickNote(state, { segs: {} }, id, act.target, now));
    default: return state;
  }
}

/** 사람 자리의 한 단계 행동 */
function actHuman(state: RoomState, randInt: RandInt): RoomState {
  const me = state.players.find((p) => !isBot(p))!;
  if (state.phase === "nomination") {
    const target = botPointTarget(state, me, randInt);
    return target === undefined ? state : unwrap(state, castPoint(state, me.id, target));
  }
  if (state.phase === "verdict") return unwrap(state, castVerdict(state, me.id, botVerdictAgree(state, me, randInt)));
  if (state.phase === "night") {
    const target = botNightTarget(state, me, randInt);
    return target === undefined ? unwrap(state, completeNight(state, me.id)) : unwrap(state, pickTarget(state, me.id, target));
  }
  return state;
}

function playOut(n: number, seed: number): { state: RoomState; phases: string[] } {
  const randInt = seededRandInt(seed);
  const created = createRoomState({ code: String(1000 + (seed % 9000)), hostNickname: "사람", hostId: "h", hostToken: "t", now: START });
  if (!created.ok) throw new Error(created.error);
  let id = 0;
  const filled = setBotCount(attachConnection(created.state, "h", "c1"), "h", n - 1, () => `b${id++}`, randInt);
  if (!filled.ok) throw new Error(String(filled.error));
  const started = startGame(filled.state, "h", START, randInt, pickKeyword);
  if (!started.ok) throw new Error(started.error);
  let state = started.state;
  let now = START;
  const phases: string[] = [];
  let acted = "";
  for (let i = 0; i < 3000 && state.phase !== "ended"; i++) {
    if (phases.at(-1) !== state.phase) phases.push(state.phase);
    state = syncBotPlan(state, now, randInt);
    const key = `${state.day ?? 0}:${state.phase}`;
    if (key !== acted) {
      acted = key;
      state = actHuman(state, randInt);
    }
    now = Math.max(now, Math.min(botWakeAt(state) ?? Infinity, nextWakeAt(state)));
    state = tick(state, now, randInt);
    const taken = takeDueBotSteps(state, now);
    state = taken.state;
    for (const step of taken.due) state = apply(state, step.botId, step.act, now);
  }
  if (phases.at(-1) !== state.phase) phases.push(state.phase);
  return { state, phases };
}

describe("4~8인 봇 판을 끝까지 돌린다 (결정 0130)", () => {
  const seen = new Set<string>();
  const table: string[] = [];
  for (const n of [4, 5, 6, 7, 8]) {
    it(`${n}인 ${GAMES}판이 모두 결과까지 간다`, () => {
      let mafiaWins = 0;
      let days = 0;
      let firstDay = 0;
      for (let g = 0; g < GAMES; g++) {
        const { state, phases } = playOut(n, n * 100_000 + g);
        expect(state.phase, `${n}인 ${g}번째: ${phases.join(" → ")}`).toBe("ended");
        if (state.winner === "mafiaWin") mafiaWins++;
        days += state.day ?? 0;
        if ((state.day ?? 0) === 1 && !phases.includes("night")) firstDay++;
        for (const row of state.voteLog ?? []) {
          if (row.exec?.passed) seen.add("통과");
          if (row.reason !== undefined) seen.add(row.reason);
        }
        if (phases.includes("answerReveal")) seen.add("첫날 정답 공개");
      }
      table.push(`${n}인: 마피아 승률 ${((mafiaWins / GAMES) * 100).toFixed(1)}% · 평균 ${(days / GAMES).toFixed(2)}일 · 첫날에 끝난 판 ${((firstDay / GAMES) * 100).toFixed(1)}%`);
    }, 120_000);
  }

  it("통과·부결·동률·첫날 정답 공개를 모두 지난다", () => {
    if (process.env.BOT_GAMES !== undefined) console.log(table.join("\n"));
    for (const path of ["통과", "rejected", "tie", "첫날 정답 공개"]) expect([...seen]).toContain(path);
  });

  it("아무도 고르지 않은 지목은 처형 없이 밤으로 간다", () => {
    let state = playUntil(5, 7, "nomination");
    while (state.phase === "nomination") state = tick(state, nextWakeAt(state), seededRandInt(1));
    expect(state.phase).toBe("night");
    expect(state.voteLog?.at(-1)?.reason).toBe("noVotes");
  });
});

/** 봇 계획을 돌리지 않고 정해진 단계까지 마감으로만 간다 */
function playUntil(n: number, seed: number, phase: RoomState["phase"]): RoomState {
  const randInt = seededRandInt(seed);
  const created = createRoomState({ code: "1234", hostNickname: "사람", hostId: "h", hostToken: "t", now: START });
  if (!created.ok) throw new Error(created.error);
  let id = 0;
  const filled = setBotCount(attachConnection(created.state, "h", "c1"), "h", n - 1, () => `b${id++}`, randInt);
  if (!filled.ok) throw new Error(String(filled.error));
  const started = startGame(filled.state, "h", START, randInt, pickKeyword);
  if (!started.ok) throw new Error(started.error);
  let state = started.state;
  for (let i = 0; i < 200 && state.phase !== phase; i++) state = tick(state, nextWakeAt(state), randInt);
  return state;
}
