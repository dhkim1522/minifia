import { describe, expect, it } from "vitest";
import { NAMETAG_H } from "../../src/world/camera";
import { eyeTagsOverlap, placeTurnTag, rankTags, spaceCompactTags } from "../../src/world/tagOrder";
import type { TagBox } from "../../src/world/tagOrder";

// 06-22 (G-06-4): 이름표 순위·맨 앞 겹침 판정. 순수 함수 — 내 이름표 맨 위, 나머지는 발 y(큰 쪽이 위)·seat(큰 쪽이 위).

const box = (seat: number, over: Partial<TagBox> = {}): TagBox => ({ seat, me: false, foot: 300, x: 100, bottom: 200, w: 100, ...over });
const zOf = (r: ReturnType<typeof rankTags>, seat: number): number => r.find((t) => t.seat === seat)!.z;
const frontOf = (r: ReturnType<typeof rankTags>, seat: number): boolean => r.find((t) => t.seat === seat)!.front;

describe("placeTurnTag", () => {
  const layout = { screenTop: 0, obstacles: [
    { left: 250, right: 710, top: 0, bottom: 58 },
    { left: 400, right: 560, top: 100, bottom: 142 },
  ] };
  const place = (x: number, bottom: number) => placeTurnTag(x, bottom, 64, 26, 44, 960, layout);

  it("차례 알약 옆에 자리가 있으면 머리 위 높이를 유지한다", () => {
    expect(place(280, 127)).toEqual({ x: 280, bottom: 127 });
    expect(place(400, 127)).toEqual({ x: 362, bottom: 127 });
    expect(place(560, 127)).toEqual({ x: 598, bottom: 127 });
  });

  it("헤더와 알약 사이를 쓸 수 있고, 실제로 늦게 나타난 요약 문구도 피한다", () => {
    expect(place(480, 127)).toEqual({ x: 480, bottom: 94 });
    const withLine = { ...layout, obstacles: [...layout.obstacles, { left: 340, right: 620, top: 151, bottom: 170 }] };
    expect(placeTurnTag(480, 171, 64, 26, 44, 960, withLine)).toEqual({ x: 480, bottom: 94 });
  });

  it("헤더가 바로 위에 있으면 얼굴을 가리는 높이로 내리지 않는다", () => {
    expect(place(480, 82)).toBeUndefined();
    expect(place(810, 45)).toEqual({ x: 810, bottom: 45 });
    expect(placeTurnTag(160, 126, 104, 26, 64, 320, {
      screenTop: 0, obstacles: [{ left: 0, right: 320, top: 0, bottom: 58 }, { left: 70, right: 250, top: 72, bottom: 113 }],
    })).toBeUndefined();
  });
});

describe("rankTags 순위 (G-06-4)", () => {
  it("빈 목록은 빈 결과다", () => {
    expect(rankTags([])).toEqual([]);
  });

  it("발끝 y 가 큰 쪽이 위, 동점이면 seat 이 큰 쪽이 위다", () => {
    const r = rankTags([box(0, { foot: 310 }), box(1, { foot: 305 }), box(2, { foot: 305 })]);
    expect(zOf(r, 0)).toBeGreaterThan(zOf(r, 2));
    expect(zOf(r, 2)).toBeGreaterThan(zOf(r, 1));
  });

  it("내 이름표는 발이 뒤여도, seat 번호가 작아도 나머지 모두보다 위다", () => {
    const r = rankTags([box(0, { me: true, foot: 100 }), box(1, { foot: 500 }), box(2, { foot: 400 })]);
    expect(zOf(r, 0)).toBeGreaterThan(zOf(r, 1));
    expect(zOf(r, 0)).toBeGreaterThan(zOf(r, 2));
    expect(zOf(r, 1)).toBeGreaterThan(zOf(r, 2));
  });

  it("z 는 0 부터 n−1 까지 서로 다른 순위다", () => {
    const r = rankTags(Array.from({ length: 8 }, (_, i) => box(i, { me: i === 3 })));
    expect(r.map((t) => t.z).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("입력 순서를 바꾸지 않고 같은 seat 의 결과를 돌려준다", () => {
    const input = [box(2), box(0), box(1)];
    const r = rankTags(input);
    expect(input.map((b) => b.seat)).toEqual([2, 0, 1]);
    expect(r.map((t) => t.seat).sort()).toEqual([0, 1, 2]);
  });
});

describe("rankTags 맨 앞 겹침 (G-06-4)", () => {
  it("8명이 한 점에 모이면 front 는 정확히 하나, 내 이름표다", () => {
    const r = rankTags(Array.from({ length: 8 }, (_, i) => box(i, { me: i === 2 })));
    expect(r.filter((t) => t.front)).toHaveLength(1);
    expect(frontOf(r, 2)).toBe(true);
  });

  it("내가 없으면 가장 높은 순위(seat 이 가장 큰 동점)가 front 다", () => {
    const r = rankTags(Array.from({ length: 8 }, (_, i) => box(i)));
    expect(r.filter((t) => t.front).map((t) => t.seat)).toEqual([7]);
  });

  it("멀리 떨어져 겹치지 않으면 아무도 front 가 아니다", () => {
    const r = rankTags([box(0, { x: 50 }), box(1, { x: 400 }), box(2, { x: 50, bottom: 400 })]);
    expect(r.every((t) => !t.front)).toBe(true);
  });

  it("한 명뿐이면 front 가 아니다", () => {
    expect(rankTags([box(0, { me: true })])).toEqual([{ seat: 0, z: 0, front: false }]);
  });

  it("변만 맞닿으면 겹침이 아니다(가로·세로)", () => {
    const side = rankTags([box(0, { x: 100, w: 100 }), box(1, { x: 200, w: 100 })]); // [50,150] 과 [150,250]
    expect(side.every((t) => !t.front)).toBe(true);
    const up = rankTags([box(0, { bottom: 200 }), box(1, { bottom: 200 + NAMETAG_H })]); // [176,200] 과 [200,224]
    expect(up.every((t) => !t.front)).toBe(true);
  });

  it("면적을 가지고 겹치면 겹침이다", () => {
    const r = rankTags([box(0, { x: 100 }), box(1, { x: 199 })]);
    expect(r.filter((t) => t.front).map((t) => t.seat)).toEqual([1]);
  });

  it("높이 h 인자를 따른다", () => {
    const r = rankTags([box(0, { bottom: 200 }), box(1, { bottom: 210 })], 5);
    expect(r.every((t) => !t.front)).toBe(true);
  });

  it("사슬 A–B 겹침, B–C 겹침, A–C 안 겹침: 자기가 겹친 모두의 위에 있는 것만 front 다", () => {
    // A [0,100] B [60,160] C [120,220] — A–B, B–C 겹침, A–C 안 겹침.
    // 순위: C(위) > B > A  → C 는 B 의 위(겹친 모두의 위)라 front, B 는 C 아래라 아니다, A 는 B 아래라 아니다
    const r = rankTags([box(0, { x: 50, foot: 100 }), box(1, { x: 110, foot: 200 }), box(2, { x: 170, foot: 300 })]);
    expect(frontOf(r, 2)).toBe(true);
    expect(frontOf(r, 1)).toBe(false);
    expect(frontOf(r, 0)).toBe(false);
  });

  it("사슬에서 가운데가 가장 위면 가운데만 front 다", () => {
    const r = rankTags([box(0, { x: 50, foot: 100 }), box(1, { x: 110, foot: 300 }), box(2, { x: 170, foot: 200 })]);
    expect(r.filter((t) => t.front).map((t) => t.seat)).toEqual([1]);
  });

  it("서로 떨어진 두 무리는 무리마다 맨 앞이 하나씩 있다", () => {
    const r = rankTags([box(0, { x: 50 }), box(1, { x: 50 }), box(2, { x: 600 }), box(3, { x: 600 })]);
    expect(r.filter((t) => t.front).map((t) => t.seat).sort()).toEqual([1, 3]);
  });
});

describe("rankTags 선두 가산 (08-12)", () => {
  it("lead 이름표는 순위에 10 이 더해져 내 이름표보다도 위다", () => {
    const r = rankTags([box(0, { me: true, foot: 400 }), box(1, { foot: 100, lead: true }), box(2, { foot: 200 })]);
    expect(zOf(r, 1)).toBe(0 + 10);
    expect(zOf(r, 0)).toBe(2);
    expect(zOf(r, 1)).toBeGreaterThan(zOf(r, 0));
  });

  it("겹친 이름표 가운데 lead 가 맨 앞이다", () => {
    const r = rankTags([box(0, { me: true }), box(1, { lead: true })]);
    expect(frontOf(r, 1)).toBe(true);
    expect(frontOf(r, 0)).toBe(false);
  });

  it("turn(차례인 사람) 이름표도 lead 처럼 순위에 10 이 더해져 내 이름표보다 위다 (09.1-07, UI-SPEC A-1)", () => {
    const r = rankTags([box(0, { me: true, foot: 400 }), box(1, { foot: 100, turn: true }), box(2, { foot: 200 })]);
    expect(zOf(r, 1)).toBe(0 + 10);
    expect(zOf(r, 1)).toBeGreaterThan(zOf(r, 0));
  });

  it("겹친 이름표 가운데 turn 이 맨 앞이고, 가산은 한 번만 더해진다(lead 이면서 turn 이어도 +10)", () => {
    const r = rankTags([box(0, { me: true }), box(1, { turn: true })]);
    expect(frontOf(r, 1)).toBe(true);
    expect(frontOf(r, 0)).toBe(false);
    expect(zOf(rankTags([box(0, { lead: true, turn: true })]), 0)).toBe(10);
  });

  it("lead 가 없으면 지금 순위 그대로다(0 부터 n−1)", () => {
    const r = rankTags([box(0, { foot: 100 }), box(1, { foot: 200 }), box(2, { foot: 300 })]);
    expect(r.map((t) => t.z)).toEqual([0, 1, 2]);
  });
});

describe("rankTags 유령 이름표 (18.1 C-3)", () => {
  it("같은 자리에 겹친 유령 이름표는 발끝이 더 아래여도 산 사람 이름표보다 아래다(산 사람이 위, front)", () => {
    const r = rankTags([box(1, { foot: 500, ghost: true }), box(2, { foot: 300 })]);
    expect(zOf(r, 2)).toBeGreaterThan(zOf(r, 1));
    expect(frontOf(r, 2)).toBe(true);
    expect(frontOf(r, 1)).toBe(false);
  });

  it("내 이름표는 내가 유령(유령 시점)이어도 맨 위다", () => {
    const r = rankTags([box(0, { me: true, foot: 100, ghost: true }), box(1, { foot: 500 }), box(2, { foot: 400, ghost: true })]);
    expect(zOf(r, 0)).toBeGreaterThan(zOf(r, 1));
    expect(zOf(r, 1)).toBeGreaterThan(zOf(r, 2));
    expect(frontOf(r, 0)).toBe(true);
  });

  it("유령끼리·산 사람끼리는 지금 순위(발끝 y, seat) 그대로다", () => {
    const r = rankTags([box(0, { foot: 310, ghost: true }), box(1, { foot: 305, ghost: true }), box(2, { foot: 320 }), box(3, { foot: 315 })]);
    expect(zOf(r, 2)).toBeGreaterThan(zOf(r, 3));
    expect(zOf(r, 3)).toBeGreaterThan(zOf(r, 0));
    expect(zOf(r, 0)).toBeGreaterThan(zOf(r, 1));
  });

  it("선두·차례 가산(+10)은 그대로 받는다(유령은 대상이 아니다)", () => {
    const r = rankTags([box(0, { foot: 500, ghost: true }), box(1, { foot: 100, lead: true })]);
    expect(zOf(r, 1)).toBeGreaterThanOrEqual(10);
    expect(zOf(r, 1)).toBeGreaterThan(zOf(r, 0));
  });
});

describe("작은 화면 고정 좌석 이름표", () => {
  it("320px 화면의 8명 긴 이름을 가리지 않되 각 좌석의 x는 유지한다", () => {
    const input = Array.from({ length: 8 }, (_, seat) => box(seat, {
      x: 62 + (seat % 2) * 173 + 12 * Math.floor((seat % 4) / 2),
      bottom: seat < 4 ? 140 : 226,
      w: 112,
      me: seat === 0,
    }));
    expect(rankTags(input).some(tag => tag.front)).toBe(true);
    const result = spaceCompactTags(input, 112, 255);
    expect(rankTags(result).every(tag => !tag.front)).toBe(true);
    expect(result.map(tag => tag.x)).toEqual(input.map(tag => tag.x));
    expect(result[0]).toBe(input[0]);
    expect(result.every(tag => tag.bottom >= 112 && tag.bottom <= 255)).toBe(true);
  });

  it("여유가 없거나 이미 겹치지 않으면 원래 좌표를 유지한다", () => {
    const cramped = [box(0), box(1)];
    expect(spaceCompactTags(cramped, 199, 201)).toEqual(cramped);
    const separated = [box(0), box(1, { x: 240 })];
    expect(spaceCompactTags(separated, 100, 300)).toEqual(separated);
  });

  it("360px 원탁에서는 긴 이름을 얼굴 쪽으로 내리지 않고 가운데 이름표의 위로 분리한다", () => {
    const input = [box(0, { x: 75, w: 126, bottom: 107 }), box(1, { x: 193, w: 56, bottom: 132 }),
      box(2, { x: 285, w: 126, bottom: 120 })];
    const result = spaceCompactTags(input, 91, 320, { center: 180 });
    expect(result.map(tag => tag.x)).toEqual(input.map(tag => tag.x));
    expect(result.map(tag => tag.bottom)).toEqual([107, 132, 101]);
    expect(rankTags(result).every(tag => !tag.front)).toBe(true);
  });

  it("320px 원탁에서 위쪽 공간이 부족하면 얼굴 순서를 유지한 채 가로로 나눠 세 이름을 보인다", () => {
    const input = [box(0, { x: 47, w: 70, bottom: 107 }), box(1, { x: 171, w: 84, bottom: 119 }),
      box(2, { x: 252, w: 112, bottom: 112 })];
    const result = spaceCompactTags(input, 91, 280, { center: 160 });
    expect(result.map(tag => tag.bottom)).toEqual(input.map(tag => tag.bottom));
    expect(result[0]!.x).toBeLessThan(result[1]!.x);
    expect(result[1]!.x).toBeLessThan(result[2]!.x);
    expect(result[2]!.x + result[2]!.w / 2).toBeLessThanOrEqual(314);
    expect(result.some((box, i) => result.slice(i + 1).some(other => eyeTagsOverlap(box, other)))).toBe(false);
  });
});
