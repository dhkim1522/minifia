// 생사 투표 규칙 시험(결정 0130-4·5). 상태는 실제 전이와 실제 규칙 함수로 만든다.
import { describe, expect, it } from "vitest";
import { noExecutionOf } from "../../shared/game/execution";
import { PHASE_DEFS, VERDICT_CAST_MS, VERDICT_REVEAL_MS, VERDICT_SPARED_MS } from "../../shared/game/phases";
import type { RoomState } from "../../shared/game/room";
import { tick } from "../../shared/game/tick";
import { castVerdict, verdictOpen, verdictStepMs, verdictTallyOf, verdictVotersOf, voidTrial, votedSeatsOf } from "../../shared/game/verdict";
import { seededRandInt } from "../helpers/seededRandom";
import { castVerdicts, revealVerdict, stateWithVerdict, unanimous } from "../helpers/voteState";

const trial = (n = 5): RoomState => stateWithVerdict(n, 1, "verdict", { candidate: 2 });
const idOf = (state: RoomState, seat: number): string => state.players.find((p) => p.seat === seat)!.id;
const next = (state: RoomState): RoomState => tick(state, state.phaseEndsAt!, seededRandInt(7));
const edit = (state: RoomState, seat: number, patch: Partial<RoomState["players"][number]>): RoomState => ({
  ...state,
  players: state.players.map((p) => (p.seat === seat ? { ...p, ...patch } : p)),
});
const err = (state: RoomState, id: string, agree: unknown): string => {
  const r = castVerdict(state, id, agree as boolean);
  return r.ok ? "ok" : r.error;
};
/** 유권자 가운데 앞에서부터 yes 명이 처형, 이어서 no 명이 살린다. 나머지는 누르지 않는다. */
const ballots = (state: RoomState, yes: number, no: number): Record<number, boolean> =>
  Object.fromEntries(verdictVotersOf(state).slice(0, yes + no).map((p, i) => [p.seat, i < yes]));
const tallyText = (state: RoomState): string => {
  const t = verdictTallyOf(state);
  return `${t.yes}:${t.no} ${t.passed ? "처형" : "생존"}`;
};

describe("단계 순서", () => {
  it("최후 변론 → 생사 투표 → 처형", () => {
    expect([PHASE_DEFS.defense.next, PHASE_DEFS.verdict.next].join()).toBe("verdict,execution");
  });
});

describe("castVerdict", () => {
  it("지목당한 사람·탈락자·모르는 사람은 던지지 못한다", () => {
    const s = edit(trial(), 4, { alive: false });
    expect([err(s, idOf(s, 2), true), err(s, idOf(s, 4), true), err(s, "nobody", true)].join()).toBe("BAD_MESSAGE,BAD_MESSAGE,BAD_MESSAGE");
    expect(verdictVotersOf(s).map((p) => p.seat).join()).toBe("0,1,3");
  });

  it("마감까지 바꿀 수 있고 마지막 값이 유효하다. 같은 값은 입력 그대로다", () => {
    const yes = castVerdicts(trial(), { 0: true });
    const no = castVerdicts(yes, { 0: false });
    expect(no.players[0]!.verdictVote).toBe(false);
    expect(castVerdicts(no, { 0: false })).toBe(no);
    expect(no.phaseEndsAt).toBe(yes.phaseEndsAt);
  });

  it("불리언이 아니면 BAD_MESSAGE, 공개 구간과 다른 단계는 WRONG_PHASE 다", () => {
    const s = trial();
    const shown = revealVerdict(s, {});
    const talk = stateWithVerdict(5, 1, "defense", { candidate: 2 });
    expect([err(s, idOf(s, 0), 1), err(shown, idOf(shown, 0), true), err(talk, idOf(talk, 0), true)].join()).toBe("BAD_MESSAGE,WRONG_PHASE,WRONG_PHASE");
  });

  it("던진 좌석만 알 수 있다", () => {
    expect(votedSeatsOf(castVerdicts(trial(), { 3: false, 0: true }))).toEqual([0, 3]);
  });
});

describe("과반 (지목당한 사람을 뺀, 자리에 있는 산 사람)", () => {
  it("5명 판(유권자 4명): 3표면 처형, 2표면 산다", () => {
    const s = trial();
    expect([[3, 1], [2, 2], [3, 0], [2, 0], [0, 0]].map(([y, n]) => tallyText(castVerdicts(s, ballots(s, y!, n!)))).join(" / ")).toBe(
      "3:1 처형 / 2:2 생존 / 3:1 처형 / 2:2 생존 / 0:4 생존",
    );
  });

  it("4~8명 모두 과반에서 한 표 모자라면 산다", () => {
    for (let n = 4; n <= 8; n += 1) {
      const s = trial(n);
      const need = Math.floor((n - 1) / 2) + 1;
      expect([n, tallyText(castVerdicts(s, ballots(s, need, 0))), tallyText(castVerdicts(s, ballots(s, need - 1, 0)))].join()).toBe(
        [n, `${need}:${n - 1 - need} 처형`, `${need - 1}:${n - need} 생존`].join(),
      );
    }
  });

  it("자리 비움은 분모에서 빠지고, 잠깐 끊긴 사람은 남는다", () => {
    const s = castVerdicts(trial(), { 0: true, 1: true });
    expect(tallyText(edit(s, 3, { away: true }))).toBe("2:1 처형");
    expect(tallyText(edit(s, 3, { connected: false }))).toBe("2:2 생존");
  });

  it("유권자가 모두 비면 산다", () => {
    let s = trial(4);
    for (const p of verdictVotersOf(s)) s = edit(s, p.seat, { away: true });
    expect(tallyText(s)).toBe("0:0 생존");
  });
});

describe("두 구간: 던지기 → 공개", () => {
  it("던지기 마감에 집계가 굳고 공개가 끝나야 처형이다", () => {
    const s = trial();
    expect([verdictOpen(s), verdictStepMs(s)].join()).toBe(`true,${VERDICT_CAST_MS}`);
    const shown = next(castVerdicts(s, unanimous(s, true)));
    expect([shown.phase, verdictOpen(shown), verdictStepMs(shown)].join()).toBe(`verdict,false,${VERDICT_REVEAL_MS}`);
    expect(shown.verdict?.count).toEqual({ yes: 4, no: 0, passed: true });
    const after = next(shown);
    expect([after.phase, after.players[2]!.alive].join()).toBe("execution,false");
    expect(after.players.some((p) => "verdictVote" in p)).toBe(false);
  });

  it("살아나면 공개가 더 길고 처형 없이 밤이다", () => {
    const s = trial();
    const shown = next(castVerdicts(s, { 0: true }));
    expect(verdictStepMs(shown)).toBe(VERDICT_SPARED_MS);
    const night = next(shown);
    expect([night.phase, noExecutionOf(night)?.reason, night.players[2]!.alive !== false].join()).toBe("night,rejected,true");
  });

  it("공개 중에 누가 나가도 굳힌 결과는 그대로다", () => {
    const s = trial();
    const shown = edit(next(castVerdicts(s, ballots(s, 3, 1))), 0, { alive: false });
    expect(next(shown).phase).toBe("execution");
  });
});

describe("사건 기록 (0130-8)", () => {
  it("누가 무엇을 던졌는지와 결과가 지목 줄에 이어 남는다. 누르지 않은 사람은 표에 없다", () => {
    const s = trial();
    const night = next(next(castVerdicts(s, { 3: false, 0: true })));
    expect(night.voteLog).toHaveLength(1);
    expect(night.voteLog![0]).toMatchObject({
      n: 1,
      cand: { candidate: 2 },
      exec: { yes: 1, no: 3, passed: false },
      votes: [{ seat: 0, agree: true }, { seat: 3, agree: false }],
      reason: "rejected",
    });
    expect(night.voteLog![0]!.points).toHaveLength(5);
  });

  it("변론자가 떠나면 심판이 무효이고 처형으로 남지 않는다", () => {
    const s = revealVerdict(trial(), {});
    const gone = voidTrial(s);
    expect([gone.verdict === undefined, gone.voteLog![0]!.exec.passed, gone.players.some((p) => "verdictVote" in p)].join()).toBe("true,false,false");
  });
});
