// 12-02: 단계별 순수 대본 (SOUND-02, D-10, D-11, D-13, D-15, LS-6, LS-11).
// 대본의 시각은 상수의 함수이고, 난수는 인자로만 받는다. 시계·서버 프레임·역할·밤 선택·채팅 본문은 입력에 없다.
// 시각 상수는 화면 모듈에서 읽어 온다(복사하지 않는다). 11페이즈 모듈은 LS-6 때문에 import 하지 못해 RESULT_AT 에 모았다.
// 시각은 모두 "그 단계 기준 시각 T0 부터 ms" 다. 시계(T0 와 현재 시각)는 부르는 쪽(감독)이 준다.
import {
  CAST_HUSH_BEFORE,
  FLIP_FROM_AT,
  FLIP_LAST_AT,
  FLIP_RESULT_AT,
  flipTimes,
  isOneVoteGame,
  NIGHT_HUSH_BEFORE,
  NIGHT_STEPS_BEFORE,
  PICK_COUNT_BEFORE,
  PICK_HUSH_BEFORE,
  POINT_FOCUS_AT,
  type VerdictCount,
} from "../../shared/game/beats";
import { EXEC_HUSH_AT, EXEC_REVEAL_AT, EXEC_VANISH_AT } from "../../shared/game/phases";
import { ANNOUNCE_MORNING_AT, ANNOUNCE_VICTIM_AT } from "../game/dayView";
import { LETTER_SEAL_AT_MS } from "../game/willLetter";
import type { BedId, SfxId } from "./recipes";

export type Rng = () => number;

/** 대본 한 줄: ms 시각에 효과음 한 번. gainDb 는 레시피 위에 더하는 dB, cents 는 음높이 이동 */
export interface ScriptItem {
  at: number;
  id: SfxId;
  gainDb?: number;
  cents?: number;
}

/** 침대 덕킹 구간: fromMs 에 db 만큼 내렸다가 toMs 에서 returnMs 에 걸쳐 복귀 */
export interface DuckSpan {
  fromMs: number;
  toMs: number;
  db: number;
  returnMs: number;
}

export interface Script {
  items: ScriptItem[];
  duck: DuckSpan | null;
  /** duck 이 끝난 자리에서 이어지는 완전한 정적 */
  hush?: DuckSpan;
}

// ───────────────────────── 시각 상수 ─────────────────────────

/** 정체 공개 전 심장 박동(lub) 시각 — 간격 850·750·650 으로 빨라지고 정적(EXEC_HUSH_AT) 전에 멎는다. dub 는 레시피 안(+160ms) */
export const HEART_AT: readonly number[] = [500, 1350, 2100, 2750];
/** 완전한 정적: 침대를 이만큼 내린다 */
export const HUSH_DB = -60;
/** 판결 앞머리 침대 덕킹 */
export const VERDICT_DUCK_DB = -14;
/** 정체가 열린 뒤 침대가 돌아오는 시간 */
export const FATE_RETURN_MS = 3_000;

/**
 * 결과 시각 — 11페이즈 시간표와 같은 값, 12-11 의 시험이 대조한다.
 * (소리 모듈은 11페이즈 모듈을 import 하지 못한다: LS-6)
 */
export const RESULT_AT = {
  flipFirst: 1200,
  flipStep: 400,
  flipMax: 8,
  flipCents: 20,
  verdict: 4600,
} as const;
export const RESULT_CLAP_DB = -10;
export const RESULT_DUCK = { db: -6, holdMs: 1400, returnMs: 250 } as const;
/** 박수 소리 셋의 간격 */
export const CLAP_STEP_MS = 80;
export const CLAP_COUNT = 3;

/** 밤 큐 규칙 — src/world/tension.ts 의 planTensionCues 와 같은 규칙의 복제(시험이 대조한다) */
export const NIGHT_CUE = {
  countMin: 2,
  countMax: 4,
  firstMin: 5000,
  firstSpread: 4000,
  gapMin: 4000,
  gapMax: 9000,
  windowMs: 28000,
  rejoinMarginMs: 1000,
} as const;

/** 편지 쓰기 조각 길이 */

// ───────────────────────── 판결 ─────────────────────────

/**
 * 지목 고르기 구간(결정 0130-2). 시각은 고르기 마감 기준이라 음수다 — 일찍 마감되면 셋·둘·하나가 함께 당겨진다.
 * 셋·둘·하나는 음이 높아지고, 마감 직전 PICK_HUSH_BEFORE 동안 정적이다.
 */
export function pickScript(): Script {
  const items: ScriptItem[] = [{ at: -PICK_COUNT_BEFORE[0], id: "tension.strings" }];
  PICK_COUNT_BEFORE.forEach((before, i) => items.push({ at: -before, id: "pick.tick", cents: PICK_TICK_CENTS[i]! }));
  return { items, duck: { fromMs: -PICK_HUSH_BEFORE, toMs: 0, db: HUSH_DB, returnMs: 900 } };
}
export const PICK_TICK_CENTS: readonly number[] = [0, 300, 700];

/** 지목 공개 구간(시작 기준): 한꺼번에 가리키는 타격음 → 지목당한 사람에게 조명이 켜지고 심장이 뛴다. 단독 최다가 없으면 타격음만 */
export function pointedScript(named: boolean): Script {
  const items: ScriptItem[] = [{ at: 0, id: "pick.point" }];
  if (named) {
    items.push({ at: POINT_FOCUS_AT, id: "pin.on" });
    for (const after of [300, 1_200, 2_000]) items.push({ at: POINT_FOCUS_AT + after, id: "verdict.heart" });
  }
  return { items, duck: null };
}

/** 생사 투표 던지기 구간(마감 기준): 남은 5초 초침과 마감 직전 정적 */
export function castScript(): Script {
  const items: ScriptItem[] = [5, 4, 3, 2, 1].map((s) => ({ at: -s * 1000, id: "timer.tick" }));
  return { items, duck: { fromMs: -CAST_HUSH_BEFORE, toMs: FLIP_FROM_AT, db: HUSH_DB, returnMs: 600 } };
}

/** 표 한 장이 뒤집힐 때마다 올라가는 음높이 */
export const FLIP_CENTS = 100;
/** 생사 투표 공개 구간(시작 기준): 한 장씩 높아지는 음 → 갈렸으면 마지막 한 표 앞 정적 → 결과(가결 의사봉 / 부결 안도음) */
export function flipScript(count: VerdictCount): Script {
  const items: ScriptItem[] = flipTimes(count).map((at, i) => ({ at, id: "verdict.flip", cents: i * FLIP_CENTS }));
  items.push({ at: FLIP_RESULT_AT, id: count.passed ? "execution.gavel" : "verdict.reject" });
  const tight = count.yes + count.no > 0 && isOneVoteGame(count);
  return { items, duck: tight ? { fromMs: FLIP_LAST_AT, toMs: FLIP_RESULT_AT, db: HUSH_DB, returnMs: 900 } : null };
}

/**
 * 정체 공개(처형 진입 T0 기준, 결정 0130-5): 빨라지는 심장 네 번 → 완전한 정적 → EXEC_REVEAL_AT 에 정체 → EXEC_VANISH_AT 에 먼지.
 * 정체가 열리기 전의 소리는 결과와 무관하게 같다. 부결·동점·0표는 처형 단계가 없어 이 대본이 없다.
 */
export function verdictScript(fate: "red" | "cold"): Script {
  const items: ScriptItem[] = HEART_AT.map((at) => ({ at, id: "verdict.heart" }));
  items.push({ at: EXEC_REVEAL_AT, id: fate === "red" ? "fate.red" : "fate.cold" }, { at: EXEC_VANISH_AT, id: "execution.rise" });
  return {
    items,
    duck: { fromMs: 0, toMs: EXEC_HUSH_AT, db: VERDICT_DUCK_DB, returnMs: 0 },
    hush: { fromMs: EXEC_HUSH_AT, toMs: EXEC_REVEAL_AT, db: HUSH_DB, returnMs: FATE_RETURN_MS },
  };
}

// ───────────────────────── 밤 ─────────────────────────

/**
 * 밤 큐 시각 목록(밤 진입 기준 ms). elapsedMs 0 이면 planTensionCues(rng) 와 같은 난수열에서 같은 목록이다.
 * elapsedMs 가 양수(밤 중간 합류)면 모든 큐가 elapsedMs + 1000 보다 뒤이고 창 안에 든다(남은 시간 안에서 다시 뽑는다).
 */
export function nightCues(rng: Rng, elapsedMs = 0): number[] {
  const r = NIGHT_CUE;
  const count = r.countMin + Math.floor(rng() * (r.countMax - r.countMin + 1));
  const cues: number[] = [];
  const base = Math.max(r.firstMin, Math.max(0, elapsedMs) + r.rejoinMarginMs + 1);
  let at = base + Math.floor(rng() * r.firstSpread);
  for (let i = 0; i < count; i += 1) {
    if (i > 0) at += r.gapMin + Math.floor(rng() * (r.gapMax - r.gapMin + 1));
    if (at >= r.windowMs) break;
    cues.push(at);
  }
  return cues;
}

/** 밤 대본: 처음부터면 night.fall(0) + 큐. 중간 합류(elapsedMs > 0)면 큐만 */
export function nightScript(rng: Rng, elapsedMs = 0): Script {
  const items: ScriptItem[] = [];
  if (elapsedMs <= 0) items.push({ at: 0, id: "night.fall" });
  for (const at of nightCues(rng, elapsedMs)) items.push({ at, id: "night.cue" });
  return { items, duck: null };
}

/** 밤의 끝(마감 기준): 발소리 네 번 → 정적. 역할·선택·결과를 입력으로 받지 않으므로 누구에게나 같다 */
export function nightEndScript(): Script {
  return {
    items: NIGHT_STEPS_BEFORE.map((before, i) => ({ at: -before, id: "night.step", gainDb: i * 1.5 })),
    duck: { fromMs: -NIGHT_HUSH_BEFORE, toMs: 0, db: HUSH_DB, returnMs: 900 },
  };
}

// ───────────────────────── 아침 ─────────────────────────

export type MorningOutcome = "calm" | "saved" | "victim";

export interface MorningInput {
  outcome: MorningOutcome;
  /** 암살 피해자가 바로 이 화면의 사람인가(killFx 가 선 본인만) */
  mine: boolean;
}

/** 칼날 소리 시각: 아침 view 도착 +50ms (killFx) */
export const MORNING_SLASH_AT = 50;

/** 아침 대본이 깔 침대 */
export interface MorningScript extends Script {
  bed: BedId;
}

/**
 * 아침 진입 기준 대본(C-5): 0 morning.dawn(+ 침대 bed.dawn, 결과와 무관) · 0 morning.blow(희생자가 있을 때) · 50 kill.slash(내가 암살 피해자일 때만) ·
 * 400 morning.calm(평화) / 400 morning.saved(구출) / 700 chalk.draw(희생자). 시각은 dayView 상수에서 읽는다.
 */
export function morningScript(input: MorningInput): MorningScript {
  const items: ScriptItem[] = [{ at: 0, id: "morning.dawn" }];
  if (input.outcome === "victim") {
    items.push({ at: 0, id: "morning.blow" });
    if (input.mine) items.push({ at: MORNING_SLASH_AT, id: "kill.slash" });
    items.push({ at: ANNOUNCE_VICTIM_AT, id: "chalk.draw" });
  } else {
    items.push({ at: ANNOUNCE_MORNING_AT, id: input.outcome === "saved" ? "morning.saved" : "morning.calm" });
  }
  items.sort((a, b) => a.at - b.at);
  return { items, duck: null, bed: "bed.dawn" };
}

// ───────────────────────── 결과 ─────────────────────────

export interface ResultInput {
  n: number;
  win: boolean;
}

function clapsAt(at: number, gainDb: number): ScriptItem[] {
  return Array.from({ length: CLAP_COUNT }, (_, i) => ({ at: at + i * CLAP_STEP_MS, id: "emote.clap" as const, gainDb }));
}

/** 결과 진입 기준: 직업 뒤집기(최대 8, 오를수록 +20 cents) → 승패 소리 + 박수 + 침대 덕킹 */
export function resultScript(input: ResultInput): Script {
  const flips = Math.min(Math.max(0, Math.floor(input.n)), RESULT_AT.flipMax);
  const items: ScriptItem[] = [];
  for (let i = 0; i < flips; i += 1) {
    items.push({ at: RESULT_AT.flipFirst + RESULT_AT.flipStep * i, id: "role.flip", cents: RESULT_AT.flipCents * i });
  }
  items.push({ at: RESULT_AT.verdict, id: input.win ? "result.win" : "result.lose" });
  items.push(...clapsAt(RESULT_AT.verdict, RESULT_CLAP_DB));
  items.sort((a, b) => a.at - b.at);
  return {
    items,
    duck: {
      fromMs: RESULT_AT.verdict,
      toMs: RESULT_AT.verdict + RESULT_DUCK.holdMs,
      db: RESULT_DUCK.db,
      returnMs: RESULT_DUCK.returnMs,
    },
  };
}

// ───────────────────────── 결과: 사건 → 소리 (12-11) ─────────────────────────
// 11페이즈 시계가 사건(뒤집기·조명)을 낼 때마다 그 사건 하나의 소리 목록을 만든다. 시각 at 은 사건 기준 상대 ms 다.
// 절대 시각 표(resultScript)가 기준이고 시험이 일치를 단언한다. 좌석·직업·닉네임은 입력에 없다.

export interface LightInput {
  win: boolean;
}

/** i 번째 직업 뒤집기(좌석 오름차순, 0 기준): role.flip 하나, i 마다 +20 cents. 최대 8번 — 그 밖은 소리 없음 */
export function flipCue(i: number): ScriptItem[] {
  if (!Number.isInteger(i) || i < 0 || i >= RESULT_AT.flipMax) return [];
  return [{ at: 0, id: "role.flip", cents: RESULT_AT.flipCents * i }];
}

/** 사건의 전말 장면이 바뀌는 순간: 카드가 놓이는 소리 한 번, 장면마다 조금씩 높게 */
export function recallCue(i: number): ScriptItem[] {
  return Number.isInteger(i) && i >= 0 && i < 3 ? [{ at: 0, id: "ui.card", cents: -300 + 150 * i }] : [];
}

/** 이긴 팀 조명 순간: 승패 소리 하나 + 이긴 팀 박수 셋(−10dB) + 침대 덕킹. 같은 win 이면 누가 불러도 같다 */
export function lightCues(input: LightInput): Script & { duck: DuckSpan } {
  return {
    items: [{ at: 0, id: input.win ? "result.win" : "result.lose" }, ...clapsAt(0, RESULT_CLAP_DB)],
    duck: { fromMs: 0, toMs: RESULT_DUCK.holdMs, db: RESULT_DUCK.db, returnMs: RESULT_DUCK.returnMs },
  };
}

// ───────────────────────── 유언 편지 ─────────────────────────

/** 공개 편지의 인장 소리. 접힘은 닫기 신호가 낸다. */
export function willScript(): Script {
  return {
    items: [{ at: LETTER_SEAL_AT_MS, id: "will.seal" }],
    duck: null,
  };
}

// ───────────────────────── 동작 소리 게이트 (12-10, D-14, T-12-39) ─────────────────────────

/** 동작 소리: 1초(창) 안에 3개까지 */
export const EMOTE_SOUND_PER_SEC = 3;
export const EMOTE_SOUND_WINDOW_MS = 1000;
/** 동시에 울리는 동작 소리 상한 — src/world/emoteCap.ts 의 EMOTE_RENDER_MAX 와 같은 값이다(소리 모듈은 world/ 를 import 하지 못해 시험이 대조한다) */
export const EMOTE_SOUND_MAX = 4;
/** 남의 동작 소리는 레시피 위에 이만큼 낮춘다(내 동작은 0dB) */
export const EMOTE_OTHERS_DB = -6;

/** 게이트 상태: 최근 수락한 동작 소리의 시작 시각과 끝날 것으로 추정한 시각(수락 시각 + 그 레시피 길이) */
export interface EmoteGateState {
  accepted: readonly { at: number; endAt: number }[];
}
export const EMOTE_GATE_EMPTY: EmoteGateState = Object.freeze({ accepted: Object.freeze([]) });

/**
 * 동작 소리 한 개를 받아들일지 정한다(순수, 시각은 인자). 최근 1000ms 안 수락이 3개이거나 활성 추정이 4개 이상이면 거절 —
 * 거절은 조용히 버리고 상태를 바꾸지 않는다(같은 객체). 수락하면 지난 항목을 정리한 새 상태를 준다. durationMs 는 이 소리의 레시피 길이.
 */
export function emoteSoundGate(state: EmoteGateState, now: number, durationMs: number): { ok: boolean; next: EmoteGateState } {
  const recent = state.accepted.filter((a) => now - a.at < EMOTE_SOUND_WINDOW_MS);
  const active = state.accepted.filter((a) => a.endAt > now);
  if (recent.length >= EMOTE_SOUND_PER_SEC || active.length >= EMOTE_SOUND_MAX) return { ok: false, next: state };
  const kept = state.accepted.filter((a) => now - a.at < EMOTE_SOUND_WINDOW_MS || a.endAt > now);
  return { ok: true, next: { accepted: [...kept, { at: now, endAt: now + Math.max(0, durationMs) }] } };
}

// ───────────────────────── 카운트다운 ─────────────────────────

function boundaryDelays(remainingMs: number, seconds: readonly number[]): number[] {
  const out: number[] = [];
  for (const s of seconds) {
    const delay = remainingMs - s * 1000;
    if (delay >= 0) out.push(delay);
  }
  return out;
}

/** 공개 카운트다운 timer.tick: 남은 5·4·3·2·1초 경계까지 남은 ms(이미 지난 경계는 뺀다). 밤·아침·결과 제외는 감독 몫 */
export function tickSchedule(remainingMs: number): number[] {
  return boundaryDelays(remainingMs, [5, 4, 3, 2, 1]);
}
