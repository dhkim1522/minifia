// 긴장 연출의 카메라 구도와 얼굴(개편 계획 3-1~3-5·3-7). 공개된 값만 따라가는지, 움직임 줄이기를 지키는지 본다.
import { describe, expect, it } from "vitest";
import { DAWN_REACT_AT, DAWN_WIDE_AT, FATE_REACT_AT, POINT_FOCUS_AT, POINT_NAME_AT } from "../../shared/game/beats";
import { EXEC_REVEAL_AT, EXECUTION_MS, MORNING_MS, MORNING_VICTIM_MS, POINT_REVEAL_MS, VERDICT_REVEAL_MS } from "../../shared/game/phases";
import type { DayView, PhaseId, RoomView } from "../../shared/protocol";
import { dayFilmOf, faceOf, reactionNow, reactionsOf, reactorsOf } from "../../src/world/reactions";
import { shotAt, shotNow, shotsOf } from "../../src/world/shots";

const END = 1_000_000;
const SEATS = [0, 1, 2, 3, 4, 5];
function viewOf(phase: PhaseId, day: Partial<DayView>, o: { dead?: number[]; me?: Partial<RoomView["me"]>; ms?: number } = {}): RoomView {
  return {
    code: "000042", phase, phaseEndsAt: END, phaseDurationMs: o.ms ?? null, phaseStartsAt: END - 15_000, serverNow: 0, minPlayers: 4, maxPlayers: 8,
    players: SEATS.map((seat) => ({ seat, nickname: `p${seat}`, connected: true, isHost: seat === 0, ...(o.dead?.includes(seat) ? { alive: false } : {}) })),
    me: { seat: 0, isHost: false, ...o.me },
    day: { n: 1, roles: [], ...day },
  };
}
const place = (seat: number) => ({ x: 2 * Math.cos((seat * Math.PI) / 3), z: 2 * Math.sin((seat * Math.PI) / 3) });
const BOX = { w: 390, h: 600 };

const pick = viewOf("nomination", { picked: { count: 1, total: 6 } });
const pointed = viewOf("nomination", { points: [{ seat: 0, target: 2 }, { seat: 1, target: 2 }, { seat: 3, target: 1 }] });
const cast = viewOf("verdict", { candidate: 2, voted: [] });
const flip = viewOf("verdict", { candidate: 2, verdictCount: { yes: 3, no: 2, passed: true } });
const fate = (mafia: boolean) => viewOf("execution", { candidate: 2, execution: { seat: 2, mafia } }, { dead: [2] });
const dawn = (eliminated?: number) => viewOf("morning", { morning: eliminated === undefined ? {} : { eliminated } }, { ms: MORNING_MS + MORNING_VICTIM_MS, dead: eliminated === undefined ? [] : [eliminated] });
const ALL = [pick, pointed, viewOf("defense", { candidate: 2 }), cast, flip, fate(true), fate(false), dawn(), dawn(3)];

describe("구도", () => {
  it("긴장 구간마다 구도가 있고 시각이 앞으로만 간다. 토론·밤에는 없다", () => {
    for (const view of ALL) {
      const at = shotsOf(view, reactorsOf(view)).map((shot) => shot.at);
      expect(at.length, view.phase).toBeGreaterThan(0);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(at.at(-1)!).toBeLessThan(END);
    }
    for (const phase of ["lobby", "discussion", "night", "ended"] as const) expect(dayFilmOf(viewOf(phase, { candidate: 2 }))).toEqual({});
  });

  it("지목 공개는 전체 → 지목당한 눈 → 얼굴 순서다", () => {
    const start = END - POINT_REVEAL_MS;
    const kind = (ms: number) => shotNow(shotsOf(pointed), start + ms)!.frame;
    expect(kind(0).kind).toBe("star");
    expect(kind(POINT_FOCUS_AT)).toEqual({ kind: "seat", seat: 2 });
    expect(kind(POINT_NAME_AT)).toMatchObject({ kind: "close", seat: 2 });
  });

  it("생사 투표는 지목당한 사람만 비춘다 — 던진 사람을 비추지 않는다", () => {
    for (const view of [cast, flip]) for (const { frame } of shotsOf(view, [0, 1])) if ("seat" in frame) expect(frame.seat).toBe(2);
  });

  it("정체는 공개 순간 전의 구도에서 새지 않는다", () => {
    const before = (mafia: boolean) => shotsOf(fate(mafia), reactorsOf(fate(mafia))).filter((shot) => shot.at < END - EXECUTION_MS + EXEC_REVEAL_AT);
    expect(before(true)).toEqual(before(false));
  });

  it("아침은 빈자리 → 남은 두 얼굴 → 전체, 당한 사람이 없으면 전체 한 장이다", () => {
    const start = END - (MORNING_MS + MORNING_VICTIM_MS);
    const shots = shotsOf(dawn(3), reactorsOf(dawn(3)));
    expect(shots.map(({ frame }) => frame.kind)).toEqual(["empty", "close", "close", "wide"]);
    expect(shots.map(({ at }) => at - start)).toEqual([0, DAWN_REACT_AT, expect.any(Number), DAWN_WIDE_AT]);
    expect(shotsOf(dawn()).map(({ frame }) => frame.kind)).toEqual(["wide"]);
  });

  it("누구에게나 같은 구도다", () => {
    for (const view of ALL) for (const me of [{ seat: 3 }, { role: "mafia" as const }]) expect(dayFilmOf({ ...view, me: { ...view.me, ...me } })).toEqual(dayFilmOf(view));
  });

  it("움직임 줄이기에서는 같은 구도에 멈춰 있고, 평소에는 다가가고 흔들린다", () => {
    const shot = shotsOf(pointed)[0]!;
    const at = (ms: number, reduced: boolean) => shotAt(shot, shot.at + ms, place, BOX, reduced);
    expect(at(1_500, true)).toEqual(at(0, true));
    expect(at(1_500, false)).not.toEqual(at(0, false));
  });

  it("쓴 의심 고깔이 모두 화면 안에 들어온다. 세로 화면의 구도는 그대로다", () => {
    const suspects = [0, 1, 3, 4].map((from) => ({ from, to: 2 }));
    for (const phase of ["defense", "verdict"] as const) {
      const plain = shotsOf(viewOf(phase, { candidate: 2 }));
      const hatted = shotsOf(viewOf(phase, { candidate: 2, suspects }));
      hatted.forEach((shot, i) => {
        if (shot.frame.kind !== "close") return;
        const box = { w: 1440, h: 650 };
        const { position: p, target: t, horizontalFov } = shotAt(shot, shot.at, place, box, true)!;
        const tanV = Math.tan(horizontalFov! / 2) * box.h / box.w;
        const pitch = Math.atan2(t.y - p.y, Math.hypot(t.x - p.x, t.z - p.z));
        const seat = place(2);
        const top = Math.atan2(1.58 + 0.35 + 2 * 0.076 - p.y, Math.hypot(seat.x - p.x, seat.z - p.z));
        expect(Math.tan(top - pitch) / tanV, `${phase} ${i}`).toBeLessThan(1);
        expect(shotAt(shot, shot.at, place, BOX, true)).toEqual(shotAt(plain[i]!, shot.at, place, BOX, true));
      });
    }
  });

  it("좌석을 찾지 못하면 카메라를 넘기지 않고, 폭이 바뀌어도 값이 유한하다", () => {
    const shot = shotsOf(cast)[0]!;
    expect(shotAt(shot, shot.at, () => null, BOX, false)).toBeNull();
    for (const box of [{ w: 320, h: 420 }, BOX, { w: 1280, h: 800 }]) for (const view of ALL) for (const s of shotsOf(view, reactorsOf(view))) {
      const camera = shotAt(s, s.at + 900, place, box, false)!;
      const numbers = [...Object.values(camera.position), ...Object.values(camera.target), camera.horizontalFov];
      expect(numbers.every(Number.isFinite)).toBe(true);
      expect(camera.horizontalFov).toBeLessThan(Math.PI * 0.75);
    }
  });
});

describe("얼굴", () => {
  it("비출 사람은 살아 있는 다른 두 사람이고 떠난 사람은 아니다", () => {
    for (const view of [fate(true), dawn(3)]) {
      const seats = reactorsOf(view);
      expect(seats).toHaveLength(2);
      expect(new Set(seats).size).toBe(2);
      expect(seats).not.toContain(view.phase === "morning" ? 3 : 2);
    }
    expect(reactorsOf(dawn())).toEqual([]);
    expect(reactorsOf(flip)).toEqual([]);
  });

  it("정체 공개 전에는 마피아였는지에 따라 얼굴이 달라지지 않는다", () => {
    const start = END - EXECUTION_MS;
    for (const seat of SEATS) for (const ms of [0, EXEC_REVEAL_AT - 1]) {
      expect(faceOf(reactionNow(reactionsOf(fate(true)), start + ms), seat)).toBe(faceOf(reactionNow(reactionsOf(fate(false)), start + ms), seat));
    }
    const late = start + FATE_REACT_AT + 700;
    expect(faceOf(reactionNow(reactionsOf(fate(true)), late), 0)).toBe("happy");
    expect(faceOf(reactionNow(reactionsOf(fate(false)), late), 0)).toBe("cry");
  });

  it("고르기 중 얼굴은 누가 골랐는지와 상관없다", () => {
    expect(reactionsOf(viewOf("nomination", { picked: { count: 5, total: 6 } }))).toEqual(reactionsOf(pick));
    expect(faceOf(null, 1)).toBe("base");
  });
});
