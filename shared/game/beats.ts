// 낮의 긴장 시간표(결정 0130, 개편 계획 3-1~3-5): 화면(dayScene.ts)과 소리(script.ts)가 같은 숫자를 쓴다.
// 순수한 상수와 공개된 합계만의 함수다. 시각·난수·역할·누가 던졌는지는 읽지 않는다.
import { majorityOf } from "./nomination";

export interface VerdictCount {
  yes: number;
  no: number;
  passed: boolean;
}

/** 지목 마감에서 거꾸로 센 셋·둘·하나와 정적(ms) */
export const PICK_COUNT_BEFORE = [2_500, 1_700, 900] as const;
export const PICK_HUSH_BEFORE = 300;
/** 지목 공개 시작 기준: 지목당한 사람 쪽으로 옮기는 순간, "N명이 가리켰다"가 뜨는 순간 */
export const POINT_FOCUS_AT = 1_700;
export const POINT_NAME_AT = 3_000;
/** 생사 투표 마감 직전 정적 */
export const CAST_HUSH_BEFORE = 500;
/** 생사 투표 공개 시작 기준: 첫 표, 마지막 한 표 앞 정적, 결과 */
export const FLIP_FROM_AT = 900;
export const FLIP_LAST_AT = 3_800;
export const FLIP_RESULT_AT = 5_700;
/** 한 표씩 뒤집는 구간의 끝: 한 표가 승부를 가르면 마지막 표를 남겨 두고 일찍, 아니면 천천히 */
const FLIP_TIGHT_UNTIL = 3_100;
const FLIP_LOOSE_UNTIL = 4_500;
/** 정체 공개 뒤 남은 사람들이 반응하는 순간 */
export const FATE_REACT_AT = 6_100;

/** 밤 마감에서 거꾸로 센 발걸음 네 번과 마지막 정적(개편 계획 3-5). 역할·선택·결과와 상관없이 모두 같다 */
export const NIGHT_STEPS_BEFORE = [2_700, 2_150, 1_600, 1_050] as const;
export const NIGHT_HUSH_BEFORE = 500;
/** 아침 시작 기준: 빈자리를 비춘 뒤 남은 두 사람의 얼굴, 전체로 물러나는 순간 */
export const DAWN_REACT_AT = 3_400;
export const DAWN_REACT_SECOND_AT = 4_900;
export const DAWN_WIDE_AT = 6_300;

/** 한 표만 달랐어도 결과가 바뀌었나 */
export function isOneVoteGame(count: VerdictCount): boolean {
  const need = majorityOf(count.yes + count.no);
  return count.passed ? count.yes === need : count.yes === need - 1;
}

/** 뒤집는 순서: 두 쪽을 번갈아 놓고 마지막은 이긴 쪽. 공개된 합계로만 만들며 누가 던졌는지와는 상관없다 */
export function flipOrder(count: VerdictCount): boolean[] {
  const win = count.passed;
  let winLeft = win ? count.yes : count.no;
  let loseLeft = win ? count.no : count.yes;
  const order: boolean[] = [];
  while (winLeft + loseLeft > 0) {
    const useLose = loseLeft > 0 && (winLeft <= 1 || order.length % 2 === 0);
    order.push(useLose ? !win : win);
    if (useLose) loseLeft -= 1;
    else winLeft -= 1;
  }
  return order;
}

/** 표마다 뒤집히는 시각(생사 투표 공개 시작 기준 ms) */
export function flipTimes(count: VerdictCount): number[] {
  const total = count.yes + count.no;
  if (total <= 0) return [];
  const tight = isOneVoteGame(count);
  const spread = tight ? total - 1 : total;
  const until = tight ? FLIP_TIGHT_UNTIL : FLIP_LOOSE_UNTIL;
  const step = spread > 1 ? (until - FLIP_FROM_AT) / (spread - 1) : 0;
  const times = Array.from({ length: spread }, (_, i) => Math.round(FLIP_FROM_AT + step * i));
  return tight ? [...times, FLIP_RESULT_AT] : times;
}

