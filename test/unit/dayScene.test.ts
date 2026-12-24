// 낮의 긴장 박자(결정 0130): 서버 마감에서 거꾸로 센 시각만으로 어느 화면이든 같은 박자를 본다.
import { describe, expect, it } from "vitest";
import { NIGHT_GRACE_MS } from "../../shared/game/early";
import {
  CAST_HUSH_BEFORE,
  NIGHT_HUSH_BEFORE,
  NIGHT_STEPS_BEFORE,
  FATE_REACT_AT,
  FLIP_FROM_AT,
  FLIP_LAST_AT,
  FLIP_RESULT_AT,
  flipOrder,
  flipTimes,
  isOneVoteGame,
  PICK_COUNT_BEFORE,
  PICK_HUSH_BEFORE,
  POINT_FOCUS_AT,
  POINT_NAME_AT,
  type VerdictCount,
} from "../../shared/game/beats";
import { majorityOf } from "../../shared/game/nomination";
import {
  EXEC_HUSH_AT,
  EXEC_REVEAL_AT,
  EXEC_VANISH_AT,
  EXECUTION_MS,
  PIN_OFF_EXEC_AT,
  POINT_COUNTDOWN_MS,
  POINT_REVEAL_MS,
  VERDICT_REVEAL_MS,
  VERDICT_SPARED_MS,
} from "../../shared/game/phases";
import type { DayView, PhaseId, RoomView } from "../../shared/protocol";
import { beatTimesOf, daySceneOf, nextBeatAt, pointedOf, sceneStartOf, voteOpenOf } from "../../src/game/dayScene";

const END = 1_000_000;

interface Opts {
  mySeat?: number;
  dead?: number[];
  endsAt?: number | null;
  me?: Partial<RoomView["me"]>;
}

function viewOf(phase: PhaseId, day: Partial<DayView> = {}, o: Opts = {}): RoomView {
  return {
    code: "000042",
    phase,
    phaseEndsAt: o.endsAt === undefined ? END : o.endsAt,
    phaseDurationMs: null,
    serverNow: 0,
    minPlayers: 4,
    maxPlayers: 8,
    players: [0, 1, 2, 3, 4].map((seat) => ({ seat, nickname: `p${seat}`, connected: true, isHost: seat === 0, ...((o.dead ?? []).includes(seat) ? { alive: false } : {}) })),
    me: { seat: o.mySeat ?? 0, isHost: false, ...o.me },
    day: { n: 1, roles: [], ...day },
  };
}

const count = (yes: number, no: number): VerdictCount => ({ yes, no, passed: yes >= majorityOf(yes + no) && yes > 0 });
/** 1~8표의 모든 합계 */
const ALL: VerdictCount[] = [];
for (let yes = 0; yes <= 7; yes++) for (let no = 0; no <= 7 - yes; no++) if (yes + no > 0) ALL.push(count(yes, no));

const picking = viewOf("nomination", { picked: { count: 2, total: 5 } });
const pointing = viewOf("nomination", { points: [{ seat: 0, target: 2 }, { seat: 1, target: 2 }, { seat: 3, target: 1 }] });
const casting = viewOf("verdict", { candidate: 2, voted: [] });
const flipping = (c: VerdictCount, o: Opts = {}) => viewOf("verdict", { candidate: 2, verdictCount: c }, o);
const fate = (mafia: boolean, o: Opts = {}) => viewOf("execution", { candidate: 2, execution: { seat: 2, mafia } }, o);

describe("한 표씩 뒤집기", () => {
  it("표를 빠짐없이 뒤집고 마지막 표는 이긴 쪽이다", () => {
    for (const c of ALL) {
      const order = flipOrder(c);
      expect([order.filter(Boolean).length, order.filter((v) => !v).length], JSON.stringify(c)).toEqual([c.yes, c.no]);
      expect(order.at(-1), JSON.stringify(c)).toBe(c.passed);
    }
  });

  it("시각은 표마다 하나이고 뒤로 가지 않으며 결과가 뜨기 전에 끝난다", () => {
    for (const c of ALL) {
      const times = flipTimes(c);
      expect(times).toHaveLength(c.yes + c.no);
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(times[0]).toBe(times.length === 1 && isOneVoteGame(c) ? FLIP_RESULT_AT : FLIP_FROM_AT);
      expect(times.at(-1)!).toBeLessThanOrEqual(FLIP_RESULT_AT);
    }
    expect(flipTimes({ yes: 0, no: 0, passed: false })).toEqual([]);
  });

  it("한 표 차이면 마지막 표를 남겨 두었다가 결과와 함께 뒤집는다", () => {
    for (const c of ALL) {
      const flipped = isOneVoteGame(c);
      const other = count(c.passed ? c.yes - 1 : c.yes + 1, c.passed ? c.no + 1 : c.no - 1);
      if (c.passed || c.no > 0) expect(flipped, JSON.stringify(c)).toBe(other.passed !== c.passed);
      if (!flipped) continue;
      const times = flipTimes(c);
      expect(times.at(-1)).toBe(FLIP_RESULT_AT);
      if (times.length > 1) expect(times.at(-2)!).toBeLessThan(FLIP_LAST_AT);
    }
  });
});

describe("박자 순서", () => {
  it("모든 박자는 제 구간 안에서 순서대로 온다", () => {
    expect(PICK_COUNT_BEFORE[0]).toBe(POINT_COUNTDOWN_MS);
    const chains = [
      [...PICK_COUNT_BEFORE, PICK_HUSH_BEFORE, 0].reverse(),
      [0, POINT_FOCUS_AT, POINT_NAME_AT, POINT_REVEAL_MS],
      [0, FLIP_FROM_AT, FLIP_LAST_AT, FLIP_RESULT_AT, VERDICT_REVEAL_MS],
      [0, FLIP_RESULT_AT, VERDICT_SPARED_MS],
      [0, EXEC_HUSH_AT, EXEC_REVEAL_AT, FATE_REACT_AT, EXEC_VANISH_AT, PIN_OFF_EXEC_AT, EXECUTION_MS],
    ];
    for (const chain of chains) for (let i = 1; i < chain.length; i++) expect(chain[i]!).toBeGreaterThan(chain[i - 1]!);
  });

  it("다음 박자 시각을 따라가면 구간의 모든 박자를 한 번씩 지나고 마감을 넘지 않는다", () => {
    for (const view of [picking, pointing, casting, flipping(count(3, 1)), flipping(count(2, 2)), fate(true)]) {
      const times = beatTimesOf(view);
      expect(times.length).toBeGreaterThan(0);
      const seen: number[] = [];
      for (let at = nextBeatAt(view, 0); at !== null; at = nextBeatAt(view, at)) seen.push(at);
      expect(seen).toEqual(times);
      expect(times.at(-1)!).toBeLessThanOrEqual(END);
    }
    for (const phase of ["discussion", "defense", "morning"] as const) expect(nextBeatAt(viewOf(phase, { candidate: 2 }), 0)).toBeNull();
    expect(beatTimesOf(viewOf("nomination", { picked: { count: 0, total: 5 } }, { endsAt: null }))).toEqual([]);
  });

  it("박자 사이에는 장면이 바뀌지 않고, 박자마다 바뀐다", () => {
    for (const view of [picking, pointing, casting, flipping(count(3, 1)), flipping(count(3, 2)), fate(false)]) {
      for (const at of beatTimesOf(view)) {
        const before = JSON.stringify(daySceneOf(view, at - 1));
        expect(JSON.stringify(daySceneOf(view, at))).not.toBe(before);
      }
    }
  });
});

describe("동시 지목", () => {
  it("고르기: 마지막 2.5초에 셋·둘·하나, 끝에 정적", () => {
    const at = (left: number) => daySceneOf(picking, END - left);
    expect(at(5_000)).toEqual({ stage: "pick", hush: false });
    expect(at(2_501)).toEqual({ stage: "pick", hush: false });
    expect(at(2_500)).toEqual({ stage: "pick", hush: false, count: 3 });
    expect(at(1_700)).toEqual({ stage: "pick", hush: false, count: 2 });
    expect(at(900)).toEqual({ stage: "pick", hush: false, count: 1 });
    expect(at(300)).toEqual({ stage: "pick", hush: true, count: 1 });
  });

  it("마감 시각이 없으면 세지 않는다", () => {
    expect(daySceneOf(viewOf("nomination", { picked: { count: 0, total: 5 } }, { endsAt: null }), END)).toEqual({ stage: "pick", hush: false });
  });

  it("공개: 손가락 → 지목당한 사람 → 몇 명이 가리켰는지", () => {
    const at = (ms: number) => daySceneOf(pointing, END - POINT_REVEAL_MS + ms);
    expect(at(0)).toEqual({ stage: "pointed", seat: 2, votes: 2, focus: false, named: false });
    expect(at(POINT_FOCUS_AT)).toMatchObject({ focus: true, named: false });
    expect(at(POINT_NAME_AT)).toMatchObject({ focus: true, named: true });
  });

  it("동률·0표면 지목당한 사람이 없다", () => {
    expect(pointedOf([{ target: 1 }, { target: 2 }])).toEqual({ votes: 1 });
    expect(pointedOf([])).toEqual({ votes: 0 });
    expect(pointedOf([{ target: 1 }, { target: 2 }, { target: 1 }])).toEqual({ seat: 1, votes: 2 });
  });
});

describe("최후 변론·생사 투표", () => {
  it("최후 변론은 말하는 사람 한 명이다", () => {
    expect(daySceneOf(viewOf("defense", { candidate: 3 }), 0)).toEqual({ stage: "defense", seat: 3 });
  });

  it("던지기: 마감 직전 정적만 있고 수도 결과도 없다", () => {
    expect(daySceneOf(casting, END - CAST_HUSH_BEFORE - 1)).toEqual({ stage: "cast", seat: 2, hush: false });
    expect(daySceneOf(casting, END - CAST_HUSH_BEFORE)).toEqual({ stage: "cast", seat: 2, hush: true });
  });

  it("공개: 처음엔 모두 덮여 있고, 한 표 차이면 '마지막 한 표'를 거쳐 결과가 난다", () => {
    const view = flipping(count(3, 1));
    const at = (ms: number) => daySceneOf(view, END - VERDICT_REVEAL_MS + ms);
    expect(at(0)).toEqual({ stage: "flip", seat: 2, shown: [], left: 4, last: false, result: false, passed: true });
    expect(at(FLIP_FROM_AT)).toMatchObject({ shown: [false], left: 3 });
    expect(at(FLIP_LAST_AT)).toMatchObject({ left: 1, last: true, result: false });
    expect(at(FLIP_RESULT_AT)).toMatchObject({ left: 0, last: false, result: true });
  });

  it("한 표로 갈리지 않는 표차에는 '마지막 한 표'가 없다", () => {
    const view = flipping(count(4, 0));
    for (let ms = 0; ms <= VERDICT_REVEAL_MS; ms += 100) expect(daySceneOf(view, END - VERDICT_REVEAL_MS + ms)).toMatchObject({ last: false });
  });

  it("살아난 판은 구간이 더 길어도 뒤집는 시각은 같다", () => {
    const view = flipping(count(1, 3));
    expect(sceneStartOf(view)).toBe(END - VERDICT_SPARED_MS);
    expect(daySceneOf(view, END - VERDICT_SPARED_MS + FLIP_RESULT_AT)).toMatchObject({ result: true, passed: false });
  });
});

describe("정체 공개", () => {
  it("공개 전 장면에는 정체 값 자체가 없고, 같은 순간에 모두에게 열린다", () => {
    for (const mafia of [true, false]) {
      const at = (ms: number) => daySceneOf(fate(mafia), END - EXECUTION_MS + ms)!;
      for (const ms of [0, EXEC_HUSH_AT, EXEC_REVEAL_AT - 1]) expect("mafia" in at(ms)).toBe(false);
      expect(at(EXEC_HUSH_AT)).toMatchObject({ hush: true, revealed: false });
      expect(at(EXEC_REVEAL_AT)).toMatchObject({ hush: false, revealed: true, mafia });
    }
    // 공개 전에는 마피아든 아니든 장면이 완전히 같다
    for (let ms = 0; ms < EXEC_REVEAL_AT; ms += 250) expect(daySceneOf(fate(true), END - EXECUTION_MS + ms)).toEqual(daySceneOf(fate(false), END - EXECUTION_MS + ms));
  });

  it("반응 → 사라짐 → 어둠", () => {
    const at = (ms: number) => daySceneOf(fate(true), END - EXECUTION_MS + ms);
    expect(at(FATE_REACT_AT)).toMatchObject({ react: true, vanish: false, dark: false });
    expect(at(EXEC_VANISH_AT)).toMatchObject({ react: false, vanish: true, dark: false });
    expect(at(PIN_OFF_EXEC_AT)).toMatchObject({ vanish: true, dark: true });
  });
});

describe("누가 보아도 같은 장면", () => {
  it("내 역할·내 선택·좌석·생존이 달라도 같다", () => {
    const strangers: Opts[] = [{ mySeat: 2 }, { mySeat: 4, dead: [4] }, { me: { role: "mafia", allies: [2], point: 3, verdictVote: true } }];
    const make: ((o?: Opts) => RoomView)[] = [
      (o) => viewOf("nomination", { picked: { count: 2, total: 5 } }, o),
      (o) => viewOf("verdict", { candidate: 2, voted: [0] }, o),
      (o) => flipping(count(2, 2), o),
      (o) => fate(true, o),
    ];
    for (const of of make) for (const o of strangers) for (const left of [9_000, 2_000, 200]) expect(daySceneOf(of(o), END - left)).toEqual(daySceneOf(of(), END - left));
  });

  it("박자가 없는 단계와 공개 값이 없는 view 는 장면이 없다", () => {
    for (const phase of ["lobby", "discussion", "night", "ended"] as const) expect(daySceneOf(viewOf(phase), 0)).toBeNull();
    for (const phase of ["nomination", "defense", "verdict", "execution"] as const) expect(daySceneOf(viewOf(phase), 0)).toBeNull();
    const { day: _day, ...bare } = viewOf("nomination");
    expect(daySceneOf(bare as RoomView, 0)).toBeNull();
  });
});

describe("voteOpenOf — 지금 누를 투표가 있는 사람", () => {
  it("지목은 고르기 구간의 산 사람 모두, 생사 투표는 변론자를 뺀 산 사람", () => {
    const open = (view: (o: Opts) => RoomView) => [view({}), view({ mySeat: 2 }), view({ mySeat: 4, dead: [4] })].map(voteOpenOf);
    expect(open((o) => viewOf("nomination", { picked: { count: 0, total: 5 } }, o))).toEqual([true, true, false]);
    expect(open((o) => viewOf("nomination", { points: [] }, o))).toEqual([false, false, false]);
    expect(open((o) => viewOf("verdict", { candidate: 2 }, o))).toEqual([true, false, false]);
    expect(open((o) => flipping(count(3, 0), o))).toEqual([false, false, false]);
    expect(open((o) => viewOf("defense", { candidate: 2 }, o))).toEqual([false, false, false]);
  });
});

describe("밤의 끝과 아침", () => {
  const night = viewOf("night");
  it("발걸음 넷을 마감에서 거꾸로 세고 끝에 정적이 온다", () => {
    expect(daySceneOf(night, END - NIGHT_STEPS_BEFORE[0] - 1)).toBeNull();
    NIGHT_STEPS_BEFORE.forEach((ms, i) => expect(daySceneOf(night, END - ms)).toEqual({ stage: "steps", step: i + 1, hush: false }));
    expect(daySceneOf(night, END - NIGHT_HUSH_BEFORE)).toEqual({ stage: "steps", step: 4, hush: true });
    expect(beatTimesOf(night)).toEqual([...NIGHT_STEPS_BEFORE, NIGHT_HUSH_BEFORE].map((ms) => END - ms));
  });

  it("역할·선택·생사가 달라도 밤의 장면은 같고, 일찍 끝나도 네 번이 다 들어간다", () => {
    const at = END - NIGHT_STEPS_BEFORE[2];
    const base = daySceneOf(night, at);
    for (const role of ["mafia", "police", "doctor", "citizen"] as const) expect(daySceneOf(viewOf("night", {}, { me: { role } }), at)).toEqual(base);
    expect(daySceneOf(viewOf("night", {}, { mySeat: 3, dead: [3] }), at)).toEqual(base);
    expect(NIGHT_STEPS_BEFORE[0]).toBeLessThan(NIGHT_GRACE_MS);
  });

  it("아침은 당한 사람이 있었는지만 담는다", () => {
    expect(daySceneOf(viewOf("morning", { morning: {} }), 0)).toEqual({ stage: "dawn", victim: false });
    expect(daySceneOf(viewOf("morning", { morning: { eliminated: 3 } }), 0)).toEqual({ stage: "dawn", victim: true });
  });
});
