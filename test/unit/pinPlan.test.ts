// 핀 조명 계획(결정 0066-6, UI-SPEC F): 공개 값(day.points·day.candidate·day.execution)에서 "무엇을 비출지"(pinOf)와 시각에 따른 위치(pinAt)를 순수하게 낸다.
import { describe, expect, it } from "vitest";
import { RUNOFF_SPOTS } from "../../shared/game/gather";
import { UNIT } from "../../shared/game/map";
import { POINT_FOCUS_AT } from "../../shared/game/beats";
import { EXECUTION_MS, PIN_OFF_EXEC_AT, POINT_REVEAL_MS } from "../../shared/game/phases";
import type { DayView, PhaseId, PointLine, PublicPlayer, RoomView } from "../../shared/protocol";
import { easeInOut, PIN_DIM, PIN_OFF_MS, PIN_ON_MS, PIN_STRENGTH, pinAt, pinLevel, pinLights, pinOf } from "../../src/world/pinPlan";

function viewOf(phase: PhaseId, day: Partial<DayView> = {}, count = 4): RoomView {
  const players: PublicPlayer[] = Array.from({ length: count }, (_, seat) => ({ seat, nickname: `p${seat}`, connected: true, isHost: seat === 0 }));
  return {
    code: "000042",
    phase,
    phaseEndsAt: null,
    phaseDurationMs: null,
    serverNow: 0,
    minPlayers: 4,
    maxPlayers: 8,
    players,
    me: { seat: 0, isHost: false },
    day: { n: 1, roles: [], ...day },
  };
}

describe("상수", () => {
  it("O-14: 켜진 세기 0.9, 실내등 x0.6, 켜짐 180ms, 꺼짐 420ms", () => {
    expect([PIN_STRENGTH, PIN_DIM, PIN_ON_MS, PIN_OFF_MS]).toEqual([0.9, 0.6, 180, 420]);
  });
});

describe("pinOf — 동시 지목", () => {
  const END = 200_000;
  const reveal = (points: PointLine[], endsAt: number | null = END): RoomView => ({ ...viewOf("nomination", { points }), phaseEndsAt: endsAt });

  it("고르는 동안에는 핀이 없다 — 누구를 볼지 아직 비밀이다", () => {
    expect(pinOf({ ...viewOf("nomination", { picked: { count: 3, total: 4 } }), phaseEndsAt: END })).toBeNull();
    expect(pinOf(viewOf("nomination"))).toBeNull();
  });

  it("공개: 단독 선두에게 손가락이 다 펴진 뒤(POINT_FOCUS_AT)부터 켜지고 단계 끝까지 이어진다", () => {
    const d = pinOf(reveal([{ seat: 0, target: 2 }, { seat: 1, target: 2 }, { seat: 3, target: 1 }]));
    const from = END - POINT_REVEAL_MS + POINT_FOCUS_AT;
    expect(d).toEqual({ mode: "fixed", seat: 2, startAt: from, endAt: Number.POSITIVE_INFINITY });
    expect(pinAt(d, from - 1)).toEqual({ on: false });
    expect(pinAt(d, from)).toEqual({ on: true, seat: 2 });
    expect(pinAt(d, END + 500)).toEqual({ on: true, seat: 2 });
  });

  it("동률·0표·마감 시각 없음은 아무도 비추지 않는다", () => {
    expect(pinOf(reveal([{ seat: 0, target: 2 }, { seat: 1, target: 3 }]))).toBeNull();
    expect(pinOf(reveal([]))).toBeNull();
    expect(pinOf(reveal([{ seat: 0, target: 2 }], null))).toBeNull();
  });

  it("토론에는 핀이 없다", () => {
    expect(pinOf(viewOf("discussion", { candidate: 3 }))).toBeNull();
  });
});

describe("easeInOut", () => {
  it("0→0, 0.5→0.5, 1→1, 단조, 양 끝에서 선형보다 느리다", () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 9);
    expect(easeInOut(1)).toBe(1);
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const v = easeInOut(i / 100);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    expect(easeInOut(0.1)).toBeLessThan(0.1);
    expect(easeInOut(0.9)).toBeGreaterThan(0.9);
  });
});

describe("pinAt", () => {
  it("null 은 꺼짐, turn 은 켜짐과 좌석", () => {
    expect(pinAt(null, 1000)).toEqual({ on: false });
    expect(pinAt({ mode: "turn", seat: 2 }, 1000)).toEqual({ on: true, seat: 2 });
  });
});

describe("pinLevel / pinLights", () => {
  it("켜질 때 180ms, 꺼질 때 420ms 로 접근한다", () => {
    expect(pinLevel(0, true, 90, false)).toBeCloseTo(0.5, 9);
    expect(pinLevel(0, true, 180, false)).toBe(1);
    expect(pinLevel(0.9, true, 500, false)).toBe(1);
    expect(pinLevel(1, false, 210, false)).toBeCloseTo(0.5, 9);
    expect(pinLevel(1, false, 420, false)).toBe(0);
    expect(pinLevel(0.1, false, 900, false)).toBe(0);
  });

  it("모션 줄이기는 계단식", () => {
    expect(pinLevel(0.3, true, 1, true)).toBe(1);
    expect(pinLevel(0.7, false, 1, true)).toBe(0);
  });

  it("빛 값: 켜진 세기 0.9 · 실내등 0.6, 꺼지면 0 · 1", () => {
    expect(pinLights(1)).toEqual({ strength: 0.9, dim: 0.6 });
    expect(pinLights(0)).toEqual({ strength: 0, dim: 1 });
    const half = pinLights(0.5);
    expect(half.strength).toBeCloseTo(0.45, 9);
    expect(half.dim).toBeCloseTo(0.8, 9);
  });
});

describe("pinOf — 정체 공개(처형자 존재 day.execution 이 켠다)", () => {
  const exec = (extra: Partial<DayView> = {}, endsAt: number | null = 100_000 + EXECUTION_MS): RoomView => ({
    ...viewOf("execution", { candidate: 4, execution: { seat: 4, mafia: false }, ...extra }, 8),
    phaseEndsAt: endsAt,
  });

  it("핀은 처형 진입부터 사라짐이 끝날 때(PIN_OFF_EXEC_AT)까지다", () => {
    expect(PIN_OFF_EXEC_AT).toBeLessThan(EXECUTION_MS);
    expect(pinOf(exec({ execution: { seat: 2, mafia: true } }))).toEqual({ mode: "fixed", seat: 2, startAt: 100_000, endAt: 100_000 + PIN_OFF_EXEC_AT });
  });

  it("마피아였든 아니었든 같은 핀이다 — 빛이 정체를 앞질러 말하지 않는다", () => {
    expect(pinOf(exec({ execution: { seat: 4, mafia: true } }))).toEqual(pinOf(exec()));
  });

  it("처형자 없음·마감 시각 없음은 핀 없음", () => {
    expect(pinOf(exec({ execution: undefined }))).toBeNull();
    expect(pinOf(exec({}, null))).toBeNull();
  });

  it("pinAt: 고정 핀은 [startAt, endAt) 안에서만 켜진다", () => {
    const d = pinOf(exec())!;
    const off = 100_000 + PIN_OFF_EXEC_AT;
    expect(pinAt(d, 99_999)).toEqual({ on: false });
    expect(pinAt(d, 100_000)).toEqual({ on: true, seat: 4 });
    expect(pinAt(d, off - 1)).toEqual({ on: true, seat: 4 });
    expect(pinAt(d, off)).toEqual({ on: false });
  });
});

describe("pinOf / pinAt — 결선 (09.1.1-14, UI-SPEC D-1: 두 후보 가운데 한 점)", () => {
  // 두 후보 자리의 한가운데(월드 단위). 서버 배치(RUNOFF_SPOTS)가 정하고 핀은 같은 값을 읽는다
  const MID = { x: (RUNOFF_SPOTS[0][0] + RUNOFF_SPOTS[1][0]) / 2 / UNIT, z: (RUNOFF_SPOTS[0][1] + RUNOFF_SPOTS[1][1]) / 2 / UNIT };

  it("결선 단계 전 구간(step 0·1·2)에서 후보 가운데 좌표 핀", () => {
    for (const step of [0, 1, 2] as const) {
      expect(pinOf(viewOf("runoff", { runoff: { cand: [2, 3], step } }))).toEqual({ mode: "point", x: MID.x, z: MID.z });
    }
  });

  it("결선이 아니면 이 핀이 아니다", () => {
    expect(pinOf(viewOf("discussion", { runoff: { cand: [2, 3], step: 1 } }))).toBeNull();
  });

  it("pinAt: point 모드는 켜짐이고 좌표를 그대로 돌려준다(좌석 없음)", () => {
    expect(pinAt({ mode: "point", x: 1.05, z: 1.05 }, 1000)).toEqual({ on: true, x: 1.05, z: 1.05 });
  });
});

describe("pinOf — 마지막 3인 (09.1.1-15, UI-SPEC E-1·F)", () => {
  const sd = (i: number, extra: Partial<NonNullable<DayView["showdown"]>> = {}): RoomView => viewOf("showdown", { showdown: { order: [0, 2, 3], i, ...extra } });
  it("한마디 차례 중·확정 뒤 사이: 말하는 사람(order[i])에게 켜진다", () => {
    expect(pinOf(sd(1, { endsAt: 9000 }))).toEqual({ mode: "turn", seat: 2 });
    expect(pinOf(sd(2, { endsAt: 9000, doneAt: 5000, word: "글" }))).toEqual({ mode: "turn", seat: 3 });
  });
  it("시간 초과(skip)도 그 사람 위에서 사이까지 켜져 있다(다음 차례 시작에 교차)", () => {
    expect(pinOf(sd(0, { endsAt: 9000, doneAt: 9000, skip: true }))).toEqual({ mode: "turn", seat: 0 });
  });
  it("모이는 중·동시 지목·공개는 핀 없음(동시 지목에서 핀은 꺼진다)", () => {
    expect(pinOf(sd(-1))).toBeNull();
    expect(pinOf(sd(3, { endsAt: 9000, voted: [] }))).toBeNull();
    expect(pinOf(sd(4, { points: [] }))).toBeNull();
  });
  it("이상한 i 는 핀 없음", () => {
    expect(pinOf(sd(7))).toBeNull();
  });
});

describe("pinOf — 최후 변론·생사 투표", () => {
  it("지목당한 사람에게 두 단계 내내 켜진다 — 마감이 당겨져도 그대로다", () => {
    for (const phase of ["defense", "verdict"] as const) {
      expect(pinOf(viewOf(phase, { candidate: 3 }))).toEqual({ mode: "turn", seat: 3 });
      expect(pinOf({ ...viewOf(phase, { candidate: 2 }), phaseEndsAt: 5000 })).toEqual({ mode: "turn", seat: 2 });
    }
  });

  it("좌석이 없거나 이상한 값이면 핀이 없다", () => {
    for (const phase of ["defense", "verdict"] as const) {
      expect(pinOf(viewOf(phase))).toBeNull();
      expect(pinOf(viewOf(phase, { candidate: -1 }))).toBeNull();
    }
  });
});
