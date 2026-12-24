// 핀 조명 계획(결정 0066-6, UI-SPEC F): "무엇을 비출지"(PinDesc)와 "시각에 따른 위치"(pinAt)를 나눈 순수 모듈.
// 판결 순간(12)·결선(14)·마지막 3인(15) 계획이 pinOf 에 자기 단계를 더해 같은 장치(렌더러 setPin)를 재사용한다.
// L22: 대상 좌석은 서버가 모두에게 공개한 값(day.points·day.candidate)에서만 나온다. 연결·스토어·개인 정보는 읽지 않는다(정적 시험 pinStaticGuard).
import { RUNOFF_SPOTS } from "../../shared/game/gather";
import { UNIT } from "../../shared/game/map";
import { EXECUTION_MS, PIN_OFF_EXEC_AT } from "../../shared/game/phases";
import type { RoomView } from "../../shared/protocol";
import { POINT_FOCUS_AT } from "../../shared/game/beats";
import { pointedOf, sceneStartOf } from "../game/dayScene";

/** 핀이 켜졌을 때 무대 점광 세기의 비율: 단계 값(0)과 선두 세기(1) 사이에서 0.9 (UI-SPEC O-14 — 육안 조정은 이 상수 한 곳) */
export const PIN_STRENGTH = 0.9;
/** 핀이 켜졌을 때 실내등(방·투표 발광)에 곱하는 값 (O-14) */
export const PIN_DIM = 0.6;
/** 켜질 때 dur-fast */
export const PIN_ON_MS = 180;
/** 꺼질 때 dur-med */
export const PIN_OFF_MS = 420;

/**
 * 무엇을 비출지. turn = 한 사람 머리 위,
 * fixed = 한 사람을 서버 시각 [startAt, endAt) 동안만 비춘다(판결 순간: 창 밖은 꺼짐),
 * point = 월드 좌표 한 점(결선: 두 후보의 가운데, 좌석과 무관)
 */
export type PinDesc =
  | { mode: "turn"; seat: number }
  | { mode: "fixed"; seat: number; startAt: number; endAt: number }
  | { mode: "point"; x: number; z: number };

/** 결선 핀: 두 후보 자리(서버 배치 RUNOFF_SPOTS, 고정소수점)의 한가운데를 월드 단위로. 후보가 걸어 오는 동안에도 같은 점이다 */
const RUNOFF_PIN: Extract<PinDesc, { mode: "point" }> = {
  mode: "point",
  x: (RUNOFF_SPOTS[0][0] + RUNOFF_SPOTS[1][0]) / 2 / UNIT,
  z: (RUNOFF_SPOTS[0][1] + RUNOFF_SPOTS[1][1]) / 2 / UNIT,
};

/**
 * 처형 단계(판결 순간)의 핀(22-12 P22-14, D-27): 처형자 존재(day.execution)가 켠다.
 * 처형자에게 처형 진입 시각(= phaseEndsAt − EXECUTION_MS)부터 PIN_OFF_EXEC_AT 까지 고정 핀. 처형 단계 길이는 고정이라 마감 앞당김이 없다.
 * 생사 투표의 turn 핀이 이 fixed 핀으로 이어진다. 처형자가 없거나(부결·동점·0표는 단계가 없다) 마감 시각이 없으면 핀이 없다.
 */
function executionPin(view: RoomView): PinDesc | null {
  const seat = view.day?.execution?.seat;
  if (typeof seat !== "number" || view.phaseEndsAt === null) return null;
  const startAt = view.phaseEndsAt - EXECUTION_MS;
  return { mode: "fixed", seat, startAt, endAt: startAt + PIN_OFF_EXEC_AT };
}

/** 최후 변론과 생사 투표: 지목당한 사람에게 단계 내내 켠다. 처형 단계 핀(fixed)이 이어받는다 */
function trialPin(view: RoomView): PinDesc | null {
  const seat = view.day?.candidate;
  return typeof seat === "number" && Number.isInteger(seat) && seat >= 0 ? { mode: "turn", seat } : null;
}

/** 마지막 3인 한마디(09.1.1-15, UI-SPEC E-1·F): 말하는 사람(차례 중·확정/시간 초과 뒤 사이)에게 켜 둔다. 모이는 중·동시 지목·공개에는 꺼진다(차례 사이의 교차는 렌더러 몫) */
function showdownPin(view: RoomView): PinDesc | null {
  const sd = view.day?.showdown;
  if (sd === undefined || !Number.isInteger(sd.i) || sd.i < 0 || sd.i > 2) return null;
  const seat = sd.order[sd.i];
  return typeof seat === "number" ? { mode: "turn", seat } : null;
}

/** 단계별 핀. 지목 공개(지목당한 사람)·최후 변론·생사 투표·정체 공개·결선(가운데 한 점)·마지막 3인 한마디(말하는 사람) */
export function pinOf(view: RoomView): PinDesc | null {
  if (view.phase === "execution") return executionPin(view);
  if (view.phase === "defense" || view.phase === "verdict") return trialPin(view);
  if (view.phase === "runoff") return RUNOFF_PIN;
  if (view.phase === "showdown") return showdownPin(view);
  if (view.phase !== "nomination") return null;
  const points = view.day?.points;
  const start = sceneStartOf(view);
  if (points === undefined || start === null || view.phaseEndsAt === null) return null; // 고르는 동안에는 핀이 없다(누구를 볼지 아직 비밀)
  const { seat } = pointedOf(points);
  return seat === undefined ? null : { mode: "fixed", seat, startAt: start + POINT_FOCUS_AT, endAt: Number.POSITIVE_INFINITY };
}

/** 0→0, 0.5→0.5, 1→1 인 부드러운 가감속(smoothstep) */
export function easeInOut(p: number): number {
  const k = Math.min(1, Math.max(0, p));
  return k * k * (3 - 2 * k);
}

export interface PinAt {
  on: boolean;
  /** 지금 비추는 좌석. point 는 없다 */
  seat?: number;
  /** point 모드의 월드 좌표 */
  x?: number;
  z?: number;
}

/** 서버 시각 serverNow 의 핀 모양. fixed 는 창 밖에서 꺼진다 */
export function pinAt(desc: PinDesc | null, serverNow: number): PinAt {
  if (desc === null) return { on: false };
  if (desc.mode === "point") return { on: true, x: desc.x, z: desc.z };
  if (desc.mode === "fixed" && (serverNow < desc.startAt || serverNow >= desc.endAt)) return { on: false };
  return { on: true, seat: desc.seat };
}

/** 켜짐 수준 k(0~1)를 dtMs 만큼 목표(on)로 옮긴다. 모션 줄이기는 계단식 */
export function pinLevel(k: number, on: boolean, dtMs: number, reduced: boolean): number {
  if (reduced) return on ? 1 : 0;
  const next = on ? k + dtMs / PIN_ON_MS : k - dtMs / PIN_OFF_MS;
  return Math.min(1, Math.max(0, next));
}

/** 켜짐 수준 k 의 렌더러 값: 점광 세기 비율과 실내등 곱 */
export function pinLights(k: number): { strength: number; dim: number } {
  return { strength: PIN_STRENGTH * k, dim: 1 - (1 - PIN_DIM) * k };
}
