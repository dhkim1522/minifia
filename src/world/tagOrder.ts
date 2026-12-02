// 이름표 순위와 맨 앞 겹침 판정(06-22, G-06-4). 순수 함수 — three 도 DOM 도 가져오지 않는다.
import { NAMETAG_H } from "./camera";

/** 이름표 하나의 판정 입력. x 는 가운데, bottom 은 아래 끝(화면 px), foot 은 발끝 화면 y */
export interface TagBox {
  seat: number;
  me: boolean;
  foot: number;
  x: number;
  bottom: number;
  w: number;
  /** 최다 득표 선두의 이름표(08-12): 순위에 LEAD_Z_BOOST 를 더해 내 이름표보다도 위에 둔다 */
  lead?: boolean;
  /** 지목에서 지금 차례인 사람의 이름표(09.1-07, UI-SPEC A-1): lead 와 같은 가산을 받는다(둘 다여도 한 번만) */
  turn?: boolean;
  /** 유령 이름표(18.1 C-3): 산 사람보다 아래, 내 것은 맨 위 */
  ghost?: boolean;
}

export interface TagObstacle {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface TurnTagLayout {
  screenTop: number;
  obstacles: readonly TagObstacle[];
}

/** Keep the tag above its head, using the nearest clear lane beside or above the turn UI. */
export function placeTurnTag(
  x: number, bottom: number, w: number, h: number, gutter: number, width: number, layout: TurnTagLayout,
): { x: number; bottom: number } | undefined {
  const gap = 6;
  const half = w / 2;
  const minBottom = layout.screenTop + h + gap;
  const fits = (at: number): boolean => at >= gutter && at <= width - gutter;
  const atHeight = (y: number): number | undefined => {
    const blockers = layout.obstacles.filter(rect => y > rect.top - gap && y - h < rect.bottom + gap);
    const isClear = (at: number): boolean => blockers.every(rect => at + half <= rect.left - gap || at - half >= rect.right + gap);
    if (isClear(x)) return x;
    // Keep the tag near enough to its own head to identify it even when neighbors are visible.
    const maxShift = Math.max(64, half + 8);
    return blockers.flatMap(rect => [rect.left - gap - half, rect.right + gap + half])
      .filter(at => fits(at) && Math.abs(at - x) <= maxShift && isClear(at))
      .sort((a, b) => Math.abs(a - x) - Math.abs(b - x))[0];
  };
  if (bottom < minBottom) return undefined;
  const near = atHeight(bottom);
  if (near !== undefined) return { x: near, bottom };
  const above = layout.obstacles.map(rect => rect.top - gap).filter(y => y >= minBottom && y < bottom).sort((a, b) => b - a);
  for (const y of above) {
    const side = atHeight(y);
    if (side !== undefined) return { x: side, bottom: y };
  }
  return undefined;
}

/** 선두·차례 이름표가 다른 이름표(0~7)보다 높게 놓이도록 순위에 더하는 값 */
export const LEAD_Z_BOOST = 10;

export interface TagRank {
  seat: number;
  /** 0 = 맨 뒤 */
  z: number;
  /** 다른 이름표와 겹치고, 겹친 모든 이름표보다 위에 있다 */
  front: boolean;
}

const EYE_TAG_GAP = 5;
const EYE_TAG_VERTICAL_GAP = 31;

export function eyeTagsOverlap(a: TagBox, b: TagBox): boolean {
  return Math.abs(a.bottom - b.bottom) < EYE_TAG_VERTICAL_GAP && Math.abs(a.x - b.x) < (a.w + b.w) / 2 + EYE_TAG_GAP;
}

/**
 * z 순위: 내 이름표가 맨 위, 그다음 산 사람, 유령 이름표가 맨 아래(18.1 C-3), 같은 등급 안에서는 발끝 화면 y 가 큰 쪽이 위(동점이면 seat 이 큰 쪽). lead·turn 은 순위에 10 을 더한다(선두·차례 이름표가 겹쳐도 가려지지 않게).
 * front: 이름표 사각형 [x − w/2, x + w/2] × [bottom − h, bottom] 이 면적을 가지고 겹치는(변만 맞닿으면 아님)
 * 이름표 가운데, 겹친 모두보다 z 가 높은 것만 true. 이름표를 밀지 않는다.
 */
export function rankTags(boxes: readonly TagBox[], h: number = NAMETAG_H): TagRank[] {
  const grade = (b: TagBox): number => (b.me ? 2 : b.ghost === true ? 0 : 1);
  const order = [...boxes].sort((p, q) => grade(p) - grade(q) || p.foot - q.foot || p.seat - q.seat);
  const z = new Map<TagBox, number>();
  order.forEach((b, rank) => z.set(b, rank + (b.lead === true || b.turn === true ? LEAD_Z_BOOST : 0)));
  const overlap = (p: TagBox, q: TagBox): boolean =>
    Math.abs(p.x - q.x) < (p.w + q.w) / 2 && Math.abs(p.bottom - q.bottom) < h;
  return boxes.map((b) => {
    const mine = z.get(b) ?? 0;
    let touching = false;
    let above = true;
    for (const o of boxes) {
      if (o === b || !overlap(b, o)) continue;
      touching = true;
      if ((z.get(o) ?? 0) > mine) above = false;
    }
    return { seat: b.seat, z: mine, front: touching && above };
  });
}

/** Give cramped seats a nearby vertical lane while keeping their horizontal association. Reserved tags stay in place. */
export function spaceCompactTags(
  boxes: readonly TagBox[], minBottom: number, maxBottom: number,
  eye?: { focus?: number; speaker?: number; center: number },
  reserved: readonly TagBox[] = [],
): TagBox[] {
  const gap = eye === undefined ? 4 : EYE_TAG_GAP;
  const step = eye === undefined ? NAMETAG_H + gap : EYE_TAG_VERTICAL_GAP;
  const placed = [...reserved];
  const bySeat = new Map<number, TagBox>();
  const priority = (box: TagBox): number => box.seat === eye?.focus ? 0 : box.seat === eye?.speaker || box.turn ? 1 : 2;
  const order = [...boxes].sort(eye === undefined
    ? (a, b) => Number(b.me) - Number(a.me)
      || Number(Boolean(b.lead || b.turn)) - Number(Boolean(a.lead || a.turn))
      || b.foot - a.foot || a.seat - b.seat
    : (a, b) => priority(a) - priority(b) || Math.abs(a.x - eye.center) - Math.abs(b.x - eye.center));
  for (const box of order) {
    const neighbors = placed.filter(other => Math.abs(other.x - box.x) < (other.w + box.w) / 2 + gap);
    // Eye view puts names directly above the head, so only move them upwards.
    const candidates = [box.bottom, ...neighbors.flatMap(other => eye === undefined
      ? [other.bottom + step, other.bottom - step] : [other.bottom - step])];
    candidates.sort((a, b) => Math.abs(a - box.bottom) - Math.abs(b - box.bottom) || b - a);
    const bottom = candidates.find(y => y >= minBottom && y <= maxBottom
      && Math.abs(y - box.bottom) <= 2 * step && (eye === undefined || y <= box.bottom)
      && neighbors.every(other => Math.abs(other.bottom - y) >= step)) ?? box.bottom;
    const next = bottom === box.bottom ? box : { ...box, bottom };
    bySeat.set(box.seat, next);
    placed.push(next);
  }
  const spaced = boxes.map(box => bySeat.get(box.seat) ?? box);
  if (eye === undefined || !spaced.some((box, i) => spaced.slice(i + 1).some(other => eyeTagsOverlap(box, other)))) return spaced;

  // When the header leaves no spare row, fit the names left to right within their head positions.
  const inset = 6;
  const sorted = [...spaced].sort((a, b) => a.x - b.x);
  let left = inset;
  const centers = sorted.map(box => {
    const x = Math.max(box.x, left + box.w / 2);
    left = x + box.w / 2 + EYE_TAG_GAP;
    return x;
  });
  let right = 2 * eye.center - inset;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const box = sorted[i]!;
    const x = Math.min(centers[i]!, right - box.w / 2);
    if (x - box.w / 2 < inset || Math.abs(x - box.x) > 28) return spaced;
    centers[i] = x;
    right = x - box.w / 2 - EYE_TAG_GAP;
  }
  sorted.forEach((box, i) => bySeat.set(box.seat, { ...box, x: centers[i]! }));
  return spaced.map(box => bySeat.get(box.seat) ?? box);
}
