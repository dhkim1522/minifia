// 긴장 연출의 카메라 구도(결정 0130, 개편 계획 3-1~3-5). "무엇을 어떻게 찍을지"(Shot)와 "그 시각의 카메라"(shotAt)를 나눈 순수 모듈.
// 시안(동시 지목·변론·생사 투표·정체 공개)의 구도와 수치를 옮겼다. 박자 시각은 dayScene·beats 와 같은 상수를 쓴다.
// 대상 좌석은 서버가 모두에게 공개한 값에서만 온다. 생사 투표 공개는 지목당한 사람만 비춘다 — 던진 사람을 비추면 누가 무엇을 던졌는지 드러난다.
import {
  CAST_HUSH_BEFORE, DAWN_REACT_AT, DAWN_REACT_SECOND_AT, DAWN_WIDE_AT, FATE_REACT_AT, FLIP_LAST_AT, FLIP_RESULT_AT, isOneVoteGame, PICK_COUNT_BEFORE, POINT_FOCUS_AT, POINT_NAME_AT,
} from "../../shared/game/beats";
import { EXEC_REVEAL_AT, EXEC_VANISH_AT } from "../../shared/game/phases";
import type { RoomView } from "../../shared/protocol";
import { pointedOf, sceneStartOf } from "../game/dayScene";
import { NOTE_MAX_VISIBLE } from "../../shared/game/postit";
import { suspectCountOf } from "../game/suspectView";
import { HAT_HEIGHT, HAT_STEP } from "./postit";
import { tableEyeAt } from "./camera";
import type { TableCamera } from "./camera";

type V3 = TableCamera["position"];
type Ground = { x: number; z: number };

/** 구도의 모양. close 는 좌석을 탁자 쪽에서 바라본다(side: 옆으로 비킨 정도, toward: 탁자 대신 이 좌석 쪽에서 — 그쪽을 보고 있는 얼굴을 앞에서 찍는다), seat 는 그 좌석의 눈으로 본다, empty 는 비어 버린 자리를 내려다본다 */
export type ShotFrame =
  | { kind: "over"; near?: boolean }
  | { kind: "star" }
  | { kind: "tilt" }
  | { kind: "wide" }
  | { kind: "empty"; seat: number }
  | { kind: "close"; seat: number; dist: number; side: number; y: number; ty: number; fov: number; toward?: number; hats?: number }
  | { kind: "seat"; seat: number };

export interface Shot {
  frame: ShotFrame;
  /** 이 구도가 시작된 서버 시각 */
  at: number;
  /** 앞 구도에서 옮겨 가는 시간. 없으면 바로 자른다 */
  from?: { frame: ShotFrame; ms: number };
  /** 대상 쪽으로 다가가는 속도(초당). 음수면 물러난다 */
  push?: number;
  /** 흔들림의 처음 크기. 1초 안에 잦아든다 */
  shake?: number;
}

const close = (seat: number, dist: number, side: number, y: number, ty: number, fov: number): Extract<ShotFrame, { kind: "close" }> => ({ kind: "close", seat, dist, side, y, ty, fov });
/** 앉은 사람의 머리 꼭대기 높이. 의심 고깔은 이 위에 쌓인다 */
const HEAD_TOP = 1.58;
const OVER: ShotFrame = { kind: "over" };
const NEAR: ShotFrame = { kind: "over", near: true };

/** 최후 변론에서 구도를 바꾸는 시각. 15초를 한 자리에서 보지 않게 두 번 바꾼다 */
export const DEFENSE_CUTS = [5_000, 10_000] as const;
/** 정체 공개 뒤 두 번째 사람의 반응으로 넘어가는 시각 */
const REACT_SECOND_AT = FATE_REACT_AT + 1_700;

/** 남은 사람의 얼굴. toward 를 보고 있으므로 그쪽 앞에서 찍는다 */
const react = (seat: number | undefined, toward: number, at: number, second = false): Shot[] => seat === undefined ? [] : [
  { frame: { ...(second ? close(seat, 1.9, -0.45, 1.42, 1.15, 46) : close(seat, 1.75, 0.5, 1.42, 1.15, 46)), toward }, at, push: 0.12 },
];

/**
 * 이 구간의 구도 목록(시각 오름차순). 낮의 긴장 구간이 아니면 빈 배열이고 보는 사람의 자리에서 본다.
 * 화면은 목록만 넘기고 어느 구도인지는 그리는 쪽이 서버 시각으로 고른다(shotNow) — 구도가 바뀔 때 화면을 다시 그리지 않아도 된다.
 * reactors 는 정체 공개·아침 뒤에 비출 남은 사람(앞에서 두 명)이다.
 */
export function shotsOf(view: RoomView, reactors: readonly number[] = []): Shot[] {
  const day = view.day;
  const end = view.phaseEndsAt;
  const start = sceneStartOf(view) ?? view.phaseStartsAt ?? null;
  if (day === undefined || end === null || start === null) return [];
  if (view.phase === "nomination") {
    if (day.points === undefined) {
      if (day.picked === undefined) return [];
      return [{ frame: OVER, at: start }, { frame: NEAR, at: end - PICK_COUNT_BEFORE[0]!, from: { frame: OVER, ms: 2_400 } }];
    }
    const { seat } = pointedOf(day.points);
    const star: Shot = { frame: { kind: "star" }, at: start, push: 0.1, shake: 0.05 };
    if (seat === undefined) return [star];
    return [
      star,
      { frame: { kind: "seat", seat }, at: start + POINT_FOCUS_AT, push: 0.1 },
      { frame: close(seat, 2.5, 0.55, 1.62, 1.02, 46), at: start + POINT_NAME_AT, push: 0.12 },
    ];
  }
  if (view.phase === "execution") {
    const seat = day.execution?.seat;
    if (seat === undefined) return [];
    const mafia = day.execution?.mafia === true;
    return [
      { frame: close(seat, 2.5, -0.55, 1.42, 1.1, 40), at: start, push: 0.34 },
      mafia
        ? { frame: close(seat, 1.62, 0.22, 1.2, 1.16, 46), at: start + EXEC_REVEAL_AT, push: 0.05, shake: 0.07 }
        : { frame: close(seat, 1.75, -0.1, 1.5, 1.15, 46), at: start + EXEC_REVEAL_AT, push: 0.05 },
      ...react(reactors[0], seat, start + FATE_REACT_AT),
      ...react(reactors[1], seat, start + REACT_SECOND_AT, true),
      { frame: { kind: "tilt" }, at: start + EXEC_VANISH_AT, push: -0.16 },
    ];
  }
  if (view.phase === "morning") {
    const gone = day.morning?.eliminated;
    if (gone === undefined) return [{ frame: { kind: "wide" }, at: start, push: 0.05 }];
    return [
      { frame: { kind: "empty", seat: gone }, at: start, push: 0.13 },
      ...react(reactors[0], gone, start + DAWN_REACT_AT),
      ...react(reactors[1], gone, start + DAWN_REACT_SECOND_AT, true),
      { frame: { kind: "wide" }, at: start + DAWN_WIDE_AT, push: -0.1 },
    ];
  }
  const seat = day.candidate;
  if (seat === undefined) return [];
  // 쓴 고깔까지 화면에 들어오게 장수를 구도에 싣는다(결정 0138)
  const hats = Math.min(suspectCountOf(view, seat), NOTE_MAX_VISIBLE);
  const hatted: typeof close = (...args) => ({ ...close(...args), ...(hats > 0 ? { hats } : {}) });
  if (view.phase === "defense") {
    return [
      { frame: hatted(seat, 2.35, 0.7, 1.4, 1.12, 42), at: start, push: 0.06 },
      { frame: hatted(seat, 1.8, -0.45, 1.42, 1.15, 44), at: start + DEFENSE_CUTS[0], push: 0.04 },
      { frame: hatted(seat, 1.7, 0.3, 1.45, 1.18, 42), at: start + DEFENSE_CUTS[1], push: 0.04 },
    ];
  }
  if (view.phase !== "verdict") return [];
  const count = day.verdictCount;
  if (count === undefined) {
    return [{ frame: hatted(seat, 2.3, -0.4, 1.5, 0.92, 46), at: start, push: 0.05 }, { frame: OVER, at: end - CAST_HUSH_BEFORE }];
  }
  return [
    { frame: hatted(seat, 2.5, -0.5, 1.42, 1.1, 46), at: start, push: 0.12 },
    ...(isOneVoteGame(count) ? [{ frame: hatted(seat, 1.9, 0.3, 1.42, 1.18, 40), at: start + FLIP_LAST_AT, push: 0.22 }] : []),
    { frame: hatted(seat, 1.8, 0.35, 1.42, 1.15, 42), at: start + FLIP_RESULT_AT, push: 0.04, ...(count.passed ? { shake: 0.05 } : {}) },
  ];
}

/** 서버 시각 serverNow 의 구도. 첫 구도가 시작되기 전(단계 앞머리)에는 첫 구도를 멈춰 둔다 */
export function shotNow(shots: readonly Shot[], serverNow: number): Shot | null {
  return shots.reduce<Shot | null>((now, shot) => shot.at <= serverNow ? shot : now, shots[0] ?? null);
}

type Pose = { p: V3; t: V3; f: number };
const v = (x: number, y: number, z: number): V3 => ({ x, y, z });

function poseOf(frame: ShotFrame, placeOf: (seat: number) => Ground | null): Pose | null {
  if (frame.kind === "over") {
    return frame.near ? { p: v(0.4, 3.75, 3.7), t: v(0, 0.85, -0.12), f: 46 } : { p: v(0.55, 4.35, 4.35), t: v(0.02, 0.8, -0.1), f: 47 };
  }
  if (frame.kind === "star") return { p: v(0.9, 5.2, 3.7), t: v(0, 0.75, -0.12), f: 45 };
  if (frame.kind === "tilt") return { p: v(-0.9, 2.9, 3.9), t: v(0, 0.92, -0.2), f: 48 };
  if (frame.kind === "wide") return { p: v(-0.6, 3.1, 4.6), t: v(0.1, 0.85, -0.2), f: 48 };
  const at = placeOf(frame.seat);
  const n = at === null ? 0 : Math.hypot(at.x, at.z);
  if (at === null || n === 0) return null;
  if (frame.kind === "empty") return { p: v(at.x * 0.1, 1.55, at.z * 0.05), t: v(at.x, 0.72, at.z), f: 48 };
  if (frame.kind === "seat") {
    const eye = tableEyeAt(at);
    return { p: { ...eye, y: 1.55 }, t: v(-at.x * 0.6, 1.0, -at.z * 0.6), f: 74 };
  }
  // 옆자리를 보는 얼굴은 탁자 쪽에서 찍으면 뒤통수가 나온다. 보는 방향과 탁자 방향의 가운데에 선다(바로 옆 몸에 가리지 않게).
  const facing = frame.toward === undefined ? null : placeOf(frame.toward);
  const fx = facing === null ? 0 : facing.x - at.x;
  const fz = facing === null ? 0 : facing.z - at.z;
  const fn = Math.hypot(fx, fz) || 1;
  const dx = -at.x / n + fx / fn;
  const dz = -at.z / n + fz / fn;
  const dn = Math.hypot(dx, dz) || 1;
  const ux = dx / dn;
  const uz = dz / dn;
  return {
    p: v(at.x + ux * frame.dist - uz * frame.side, frame.y, at.z + uz * frame.dist + ux * frame.side),
    t: v(at.x, frame.ty, at.z),
    f: frame.fov,
  };
}

const mix = (a: number, b: number, k: number): number => a + (b - a) * k;
const mixV = (a: V3, b: V3, k: number): V3 => v(mix(a.x, b.x, k), mix(a.y, b.y, k), mix(a.z, b.z, k));
const ease = (k: number): number => k * k * (3 - 2 * k);

/** 고깔 끝이 화면 위로 나가면 바라보는 높이를 조금 올리고 그만큼만 뒤로 물러난다. 세로 화면은 위가 넉넉해 그대로다. */
function fitHats(pose: Pose, hats: number, tanV: number): Pose {
  const over = HEAD_TOP + HAT_HEIGHT + (hats - 1) * HAT_STEP - pose.t.y;
  const room = tanV * 0.88;
  const d = v(pose.p.x - pose.t.x, pose.p.y - pose.t.y, pose.p.z - pose.t.z);
  const n = Math.hypot(d.x, d.y, d.z);
  if (n * room >= over) return pose;
  const lift = Math.min(0.15, over - n * room);
  const k = Math.max(1, (over - lift) / room / n);
  const t = v(pose.t.x, pose.t.y + lift, pose.t.z);
  return { ...pose, t, p: v(t.x + d.x * k, t.y + d.y * k, t.z + d.z * k) };
}

/** 다가가더라도 이보다 가까이는 가지 않는다 */
const NEAREST = 0.95;

/**
 * 서버 시각 serverNow 의 카메라. 좌석을 찾지 못하면 null.
 * box 는 장면이 보이는 네모(헤더와 아래 칸을 뺀 크기)다. 세로로 길면 가로 시야를, 가로로 길면 세로 시야를 기준으로 잡아 구도를 지킨다.
 * reduced(움직임 줄이기)면 구도만 바꾸고 옮겨 가기·다가가기·흔들림은 모두 뺀다.
 */
export function shotAt(shot: Shot, serverNow: number, placeOf: (seat: number) => Ground | null, box: { w: number; h: number }, reduced: boolean): TableCamera | null {
  let pose = poseOf(shot.frame, placeOf);
  if (pose === null) return null;
  const sec = Math.max(0, serverNow - shot.at) / 1000;
  if (!reduced) {
    if (shot.from !== undefined && shot.from.ms > 0) {
      const before = poseOf(shot.from.frame, placeOf);
      const k = ease(Math.min(1, (sec * 1000) / shot.from.ms));
      if (before !== null) pose = { p: mixV(before.p, pose.p, k), t: mixV(before.t, pose.t, k), f: mix(before.f, pose.f, k) };
    }
    if (shot.push) {
      const d = v(pose.t.x - pose.p.x, pose.t.y - pose.p.y, pose.t.z - pose.p.z);
      const n = Math.hypot(d.x, d.y, d.z);
      const k = Math.min(shot.push * sec, Math.max(0, n - NEAREST)) / n;
      pose = { ...pose, p: v(pose.p.x + d.x * k, pose.p.y + d.y * k, pose.p.z + d.z * k) };
    }
    if (shot.shake) {
      const s = shot.shake * Math.exp(-sec * 7);
      const j = v(Math.sin(sec * 71) * s, Math.sin(sec * 87 + 1) * s, Math.sin(sec * 63 + 2) * s);
      pose = { ...pose, p: v(pose.p.x + j.x, pose.p.y + j.y, pose.p.z + j.z), t: v(pose.t.x + j.x / 2, pose.t.y + j.y / 2, pose.t.z) };
    }
  }
  const rad = pose.f * Math.PI / 180;
  const aspect = box.w / Math.max(1, box.h);
  const tan = aspect < 1 ? Math.tan(rad / 2) : Math.tan(rad * 0.56) * aspect;
  if (shot.frame.kind === "close" && shot.frame.hats !== undefined) pose = fitHats(pose, shot.frame.hats, tan / aspect);
  return { mode: "shot", position: pose.p, target: pose.t, horizontalFov: 2 * Math.atan(tan) };
}
