// 동시 지목 규칙 시험(결정 0130-2). 상태는 실제 전이(startGame·tick)와 실제 규칙 함수로 만든다.
// 문장마다 시험이 하나 이상 있다: 고르기·공개 두 구간 / 마감까지 바꾸기 / 자기 자신·탈락자 금지 / 최다 한 명이면 변론 / 동률·0표면 밤.
import { describe, expect, it } from "vitest";
import {
  castPoint,
  enterNomination,
  majorityOf,
  nominationStepMs,
  pickedCountOf,
  pointLinesOf,
  resolveNomination,
  stepNomination,
  tallyPoints,
} from "../../shared/game/nomination";
import { noExecutionOf } from "../../shared/game/execution";
import { PHASE_DEFS, POINT_PICK_MS, POINT_REVEAL_MS } from "../../shared/game/phases";
import type { RoomState } from "../../shared/game/room";
import { tick } from "../../shared/game/tick";
import { seededRandInt } from "../helpers/seededRandom";
import { castPoints, everyoneAt, nominationSpanMs, startedAt } from "../helpers/voteState";

const idOf = (state: RoomState, seat: number): string => state.players.find((p) => p.seat === seat)!.id;
const next = (state: RoomState): RoomState => tick(state, state.phaseEndsAt!, seededRandInt(7));
const edit = (state: RoomState, seat: number, patch: Partial<RoomState["players"][number]>): RoomState => ({
  ...state,
  players: state.players.map((p) => (p.seat === seat ? { ...p, ...patch } : p)),
});
const pick = (state: RoomState, seat: number, target: number): RoomState => {
  const r = castPoint(state, idOf(state, seat), target);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};
const err = (state: RoomState, id: string, target: number): string => {
  const r = castPoint(state, id, target);
  return r.ok ? "ok" : r.error;
};
function freeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
}

describe("majorityOf", () => {
  it("과반은 ⌊n ÷ 2⌋ + 1 이다", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(majorityOf).join()).toBe("1,2,2,3,3,4,4,5");
  });
});

describe("두 구간: 고르기 → 공개", () => {
  it("토론 다음은 동시 지목이고 그 다음은 최후 변론이다", () => {
    expect([PHASE_DEFS.discussion.next, PHASE_DEFS.nomination.next].join()).toBe("nomination,defense");
  });

  it("들어가면 고르기 구간이고 남아 있던 선택은 지워진다", () => {
    const s = startedAt(5, 1, "nomination");
    expect(s.pointing).toEqual({ step: "pick" });
    const dirty = enterNomination(edit(s, 0, { nominate: 1 }));
    expect(dirty.players.some((p) => "nominate" in p)).toBe(false);
    expect(nominationStepMs(s)).toBe(POINT_PICK_MS);
  });

  it("고르기 마감에 선택을 굳혀 공개로 넘어가고, 공개가 끝나야 다음 단계다", () => {
    const s = pick(startedAt(5, 1, "nomination"), 0, 1);
    const revealed = next(s);
    expect([revealed.phase, revealed.pointing?.step, revealed.phaseEndsAt! - s.phaseEndsAt!].join()).toBe(`nomination,reveal,${POINT_REVEAL_MS}`);
    expect(pointLinesOf(revealed)).toEqual([{ seat: 0, target: 1 }]);
    expect(revealed.players.some((p) => "nominate" in p)).toBe(false);
    expect(next(revealed).phase).toBe("defense");
  });

  it("공개 중에 고른 사람이 나가도 굳혀 둔 줄은 그대로다", () => {
    const revealed = castPoints(startedAt(5, 1, "nomination"), { 0: 1, 2: 1 });
    expect(pointLinesOf(edit(revealed, 0, { alive: false }))).toEqual([{ seat: 0, target: 1 }, { seat: 2, target: 1 }]);
  });

  it("전체 길이는 고르기 + 공개다", () => {
    expect(nominationSpanMs(startedAt(4, 1, "nomination"), 3)).toBe(POINT_PICK_MS + POINT_REVEAL_MS);
  });
});

describe("고르기", () => {
  it("마감까지 바꿀 수 있고 마지막 선택만 남는다", () => {
    const s = pick(pick(startedAt(5, 1, "nomination"), 0, 1), 0, 2);
    expect(pointLinesOf(s)).toEqual([{ seat: 0, target: 2 }]);
  });

  it("같은 사람을 다시 고르면 입력 그대로다", () => {
    const s = pick(startedAt(5, 1, "nomination"), 0, 1);
    expect(pick(s, 0, 1)).toBe(s);
  });

  it("자기 자신·탈락자·빈자리는 고를 수 없고, 탈락자와 모르는 사람은 고르지 못한다", () => {
    const s = edit(startedAt(5, 1, "nomination"), 4, { alive: false });
    const all = [err(s, idOf(s, 0), 0), err(s, idOf(s, 0), 4), err(s, idOf(s, 0), 7), err(s, idOf(s, 0), 1.5), err(s, idOf(s, 4), 0), err(s, "nobody", 0)];
    expect(new Set(all)).toEqual(new Set(["BAD_MESSAGE"]));
  });

  it("공개 구간과 다른 단계에서는 WRONG_PHASE 다", () => {
    const revealed = castPoints(startedAt(5, 1, "nomination"), { 0: 1 });
    const talk = startedAt(5, 1, "discussion");
    expect([err(revealed, idOf(revealed, 2), 1), err(talk, idOf(talk, 0), 1)].join()).toBe("WRONG_PHASE,WRONG_PHASE");
  });

  it("고른 사람 수는 자리에 있는 산 사람만 센다", () => {
    let s = pick(pick(startedAt(5, 1, "nomination"), 0, 1), 3, 1);
    expect(pickedCountOf(s)).toEqual({ count: 2, total: 5 });
    s = edit(edit(s, 3, { away: true }), 4, { alive: false });
    expect(pickedCountOf(s)).toEqual({ count: 1, total: 3 });
  });

  it("고른 뒤 연결이 끊긴 사람의 선택도 센다", () => {
    const s = edit(pick(startedAt(5, 1, "nomination"), 0, 1), 0, { connected: false });
    expect(tallyPoints(s).counts).toEqual({ 1: 1 });
  });
});

describe("집계", () => {
  it("탈락한 사람의 선택과 탈락한 대상을 고른 선택은 세지 않는다", () => {
    let s = pick(pick(pick(startedAt(5, 1, "nomination"), 0, 1), 2, 3), 4, 1);
    s = edit(edit(s, 0, { alive: false }), 3, { alive: false });
    expect(tallyPoints(s).votes).toEqual([{ seat: 4, target: 1 }]);
  });

  it("4~8명: 한 명에게 몰리면 그 사람이 단독 선두다", () => {
    for (let n = 4; n <= 8; n += 1) {
      const s = startedAt(n, n, "nomination");
      const t = tallyPoints(castPoints(s, everyoneAt(s, 2)));
      expect([n, t.leader, t.counts[2], t.votes.length].join()).toBe([n, 2, n - 1, n].join());
    }
  });

  it("최다가 한 명이면 그 사람이 변론하고 생사 투표의 대상이 된다", () => {
    const s = next(castPoints(startedAt(5, 1, "nomination"), { 0: 2, 1: 2, 2: 0 }));
    expect([s.phase, s.verdict?.candidate, s.verdict?.passed].join()).toBe("defense,2,false");
    expect("pointing" in s).toBe(false);
  });

  it("동률이면 처형 없이 밤이고 이유는 tie 다", () => {
    for (const points of [{ 0: 1, 1: 0 }, { 0: 1, 1: 2, 2: 0 }] as Record<number, number>[]) {
      const s = next(castPoints(startedAt(5, 1, "nomination"), points));
      expect([s.phase, noExecutionOf(s)?.reason, s.verdict === undefined].join()).toBe("night,tie,true");
    }
  });

  it("아무도 고르지 않으면 처형 없이 밤이고 이유는 noVotes 다", () => {
    const s = next(next(startedAt(5, 1, "nomination")));
    expect([s.phase, noExecutionOf(s)?.reason].join()).toBe("night,noVotes");
  });

  it("공개 중에 단독 선두가 떠나면 변론 없이 밤이다", () => {
    const s = edit(castPoints(startedAt(6, 1, "nomination"), { 0: 2, 1: 2 }), 2, { alive: false });
    expect(resolveNomination(s)).toMatchObject({ next: "night" });
  });
});

describe("사건 기록 (0130-8)", () => {
  it("누가 누구를 가리켰는지와 뽑힌 사람이 그날 줄에 남는다", () => {
    const s = next(castPoints(startedAt(5, 1, "nomination"), { 3: 2, 0: 2, 2: 0 }));
    expect(s.voteLog).toEqual([
      { n: 1, exec: { yes: 0, no: 0, passed: false }, cand: { candidate: 2 }, points: [{ seat: 0, target: 2 }, { seat: 2, target: 0 }, { seat: 3, target: 2 }] },
    ]);
  });

  it("지난날 줄은 그대로 두고 더한다", () => {
    const past = { n: 0, exec: { yes: 1, no: 2, passed: false }, cand: {} };
    const s = next({ ...castPoints(startedAt(5, 1, "nomination"), {}), voteLog: [past] });
    expect(s.voteLog).toHaveLength(2);
    expect(s.voteLog![0]).toEqual(past);
  });
});

describe("순수성", () => {
  it("입력을 얼려도 모든 함수가 돌고 입력을 바꾸지 않는다", () => {
    const s = freeze(startedAt(5, 1, "nomination"));
    const picked = freeze(pick(s, 0, 1));
    const shown = freeze(stepNomination(picked).state);
    expect(() => [tallyPoints(picked), pickedCountOf(picked), resolveNomination(shown)]).not.toThrow();
  });
});
