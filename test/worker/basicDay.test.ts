// 낮 한 바퀴 DO 시험(결정 0130-1): 토론 끝내기 → 동시 지목 → 최후 변론 → 생사 투표 → 처형 → 밤을 실제 방 DO 와 소켓 프레임으로 돈다.
// 구간별 규칙은 trial.test.ts 가 본다. 여기서는 한 소켓이 받는 단계의 순서와, 꺼 둔 결선·결전이 끼지 않는지를 본다.
import { describe, expect, it } from "vitest";
import type { RoomView, ServerMessage } from "../../shared/protocol";
import { closePhase, endAs, everyoneAt, framesOf, lastViewOf, mark, openDiscussionSkip, pointAll, settle, startedGame, storedRoom, threeAliveGame, verdictAll } from "./helpers";
import type { Game } from "./helpers";

const viewsOf = (msgs: ServerMessage[]): RoomView[] =>
  msgs.filter((m): m is Extract<ServerMessage, { t: "state" }> => m.t === "state").map((m) => m.view);

/** 모든 소켓의 프레임을 비운다(서버가 단계 진입으로 보낸 프레임이 관찰 구간 앞에 놓이게). */
async function settleAll(g: Game): Promise<void> {
  for (const sock of g.socks) await settle(sock, mark(sock));
}

/** 토론 건너뛰기 전원 동의로 지목에 들어선다. */
async function intoNomination(g: Game): Promise<void> {
  await openDiscussionSkip(g.code);
  for (const a of g.actors) {
    endAs(a.sock, true);
    await settle(a.sock, mark(a.sock));
  }
  await settleAll(g);
  expect((await storedRoom(g.code)).phase).toBe("nomination");
}

/** 소켓마다 from 뒤로 받은 단계를 순서대로, 이어진 같은 단계는 하나로 접는다. */
const phasesSince = (g: Game, from: number[]): string[] =>
  g.socks.map((s, i) => viewsOf(framesOf(s).slice(from[i]!)).map((v) => v.phase).filter((p, j, all) => p !== all[j - 1]).join(">"));

describe("낮 흐름 (결정 0130-1)", () => {
  it("토론 끝내기 전원 동의 → 지목 → 변론 → 생사 투표 → 처형 → 밤. 첫날에도 처형하고, 결선·결전은 끼지 않는다", async () => {
    const g = await startedGame("discussion", 3);
    const from = g.socks.map(mark);
    await intoNomination(g);
    const accused = g.actors.find((a) => a.role !== "mafia")!;
    await pointAll(g.code, g.actors, everyoneAt(g.actors, accused.seat));
    await closePhase(g.code); // 변론 → 생사 투표
    await verdictAll(g.code, g.actors, Object.fromEntries(g.actors.filter((a) => a !== accused).map((a) => [a.seat, true])));
    const execution = await storedRoom(g.code);
    expect(`${execution.phase}/${execution.day}`).toBe("execution/1");
    expect(execution.players.find((p) => p.seat === accused.seat)!.alive).toBe(false);
    await closePhase(g.code);
    await settleAll(g);
    expect(phasesSince(g, from)).toEqual(Array(4).fill("discussion>nomination>defense>verdict>execution>night"));
  }, 90_000);

  it("살아난 날은 처형 단계 없이 밤으로 간다", async () => {
    const g = await startedGame("nomination", 3);
    const from = g.socks.map(mark);
    const accused = g.actors[1]!;
    await pointAll(g.code, g.actors, everyoneAt(g.actors, accused.seat));
    await closePhase(g.code);
    await verdictAll(g.code, g.actors, {});
    await settleAll(g);
    expect(phasesSince(g, from)).toEqual(Array(4).fill("nomination>defense>verdict>night"));
  }, 60_000);

  it("변론할 사람이 정해지지 않은 날은 지목에서 바로 밤으로 간다", async () => {
    const g = await startedGame("nomination", 3);
    const from = g.socks.map(mark);
    await pointAll(g.code, g.actors, {});
    await settleAll(g);
    expect(phasesSince(g, from)).toEqual(Array(4).fill("nomination>night"));
  }, 60_000);

  it("산 사람이 셋 남은 날도 낮 시작 발표 뒤 같은 토론으로 간다", async () => {
    const g = await threeAliveGame();
    const from = g.socks.map(mark);
    await closePhase(g.code); // 낮 시작 → 토론
    await settleAll(g);
    expect(g.socks.map((s) => lastViewOf(s).phase).join(",")).toBe("discussion,discussion,discussion,discussion");
    expect(phasesSince(g, from).join("|").includes("showdown")).toBe(false);
  }, 60_000);
});
