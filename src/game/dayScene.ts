// 낮의 긴장 박자(결정 0130, 개편 계획 3-1~3-4): 동시 지목 → 생사 투표 → 정체 공개가 "지금 몇 번째 박자인가"를 정한다.
// 순수: 시각은 인자 serverNow 로만 받는다. 입력은 서버가 모두에게 보낸 공개 값(phase·phaseEndsAt·day)뿐이라 어느 화면에서도 같은 순간에 같은 박자다.
// 모든 박자는 서버 마감(phaseEndsAt)에서 거꾸로 센다 — 일찍 마감돼도, 늦게 들어와도, 새로고침해도 현재 박자부터 이어진다.
// 개인 값(me.*)은 읽지 않는다. 화면·소리·카메라가 모두 이 모듈 하나를 본다.
import {
  CAST_HUSH_BEFORE,
  FATE_REACT_AT,
  FLIP_LAST_AT,
  FLIP_RESULT_AT,
  flipOrder,
  flipTimes,
  isOneVoteGame,
  NIGHT_HUSH_BEFORE,
  NIGHT_STEPS_BEFORE,
  PICK_COUNT_BEFORE,
  PICK_HUSH_BEFORE,
  POINT_FOCUS_AT,
  POINT_NAME_AT,
} from "../../shared/game/beats";
import {
  EXEC_HUSH_AT,
  EXEC_REVEAL_AT,
  EXEC_VANISH_AT,
  EXECUTION_MS,
  PIN_OFF_EXEC_AT,
  POINT_REVEAL_MS,
  VERDICT_REVEAL_MS,
  VERDICT_SPARED_MS,
} from "../../shared/game/phases";
import type { RoomView } from "../../shared/protocol";

export type DayBeat =
  /** 동시 지목 고르기. count 는 셋·둘·하나, 그 전에는 없다 */
  | { stage: "pick"; count?: 3 | 2 | 1; hush: boolean }
  /** 동시 지목 공개. seat 는 가장 많이 지목된 한 사람(동률·0표면 없다) */
  | { stage: "pointed"; focus: boolean; named: boolean; seat?: number; votes: number }
  | { stage: "defense"; seat: number }
  | { stage: "cast"; seat: number; hush: boolean }
  /** 생사 투표 공개. shown 은 지금까지 뒤집힌 표(true 처형 · false 살린다), left 는 아직 덮인 표 수 */
  | { stage: "flip"; seat: number; shown: boolean[]; left: number; last: boolean; result: boolean; passed: boolean }
  /** 정체 공개. mafia 는 공개된 뒤에만 있다 — 그 전 화면 어디에도 그리지 않는다 */
  | { stage: "fate"; seat: number; hush: boolean; revealed: boolean; mafia?: boolean; react: boolean; vanish: boolean; dark: boolean }
  /** 밤의 마지막 발소리. step 은 지금까지 들린 발소리 수(1~4). 누가 움직이는지와 상관없이 모두 같다 */
  | { stage: "steps"; step: number; hush: boolean }
  /** 아침. victim 은 밤에 당한 사람이 있었나 */
  | { stage: "dawn"; victim: boolean };

/** 가장 많이 지목된 한 사람과 그 수. 동률·0표면 seat 가 없다 */
export function pointedOf(points: readonly { target: number }[]): { seat?: number; votes: number } {
  const counts = new Map<number, number>();
  for (const { target } of points) counts.set(target, (counts.get(target) ?? 0) + 1);
  const votes = Math.max(0, ...counts.values());
  const top = [...counts].filter(([, n]) => n === votes);
  return top.length === 1 ? { seat: top[0]![0], votes } : { votes };
}

/** 지금 구간의 시작 시각(서버 시계). 고르기·던지기 구간은 마감에서 거꾸로 세므로 시작이 없다 */
export function sceneStartOf(view: RoomView): number | null {
  const end = view.phaseEndsAt;
  if (end === null) return null;
  if (view.phase === "nomination" && view.day?.points !== undefined) return end - POINT_REVEAL_MS;
  if (view.phase === "verdict" && view.day?.verdictCount !== undefined) return end - (view.day.verdictCount.passed ? VERDICT_REVEAL_MS : VERDICT_SPARED_MS);
  if (view.phase === "execution") return end - EXECUTION_MS;
  if (view.phase === "morning" && view.phaseDurationMs !== null) return end - view.phaseDurationMs;
  return null;
}

/** 이 구간에서 박자가 바뀌는 시각들(서버 시계, 오름차순) */
export function beatTimesOf(view: RoomView): number[] {
  const end = view.phaseEndsAt;
  if (end === null) return [];
  const start = sceneStartOf(view);
  if (view.phase === "nomination") {
    return start === null ? [...PICK_COUNT_BEFORE, PICK_HUSH_BEFORE].map((ms) => end - ms) : [POINT_FOCUS_AT, POINT_NAME_AT].map((ms) => start + ms);
  }
  if (view.phase === "verdict") {
    const count = view.day?.verdictCount;
    if (start === null || count === undefined) return [end - CAST_HUSH_BEFORE];
    return [...new Set([...flipTimes(count), ...(isOneVoteGame(count) ? [FLIP_LAST_AT] : []), FLIP_RESULT_AT])].sort((a, b) => a - b).map((ms) => start + ms);
  }
  if (view.phase === "execution" && start !== null) {
    return [EXEC_HUSH_AT, EXEC_REVEAL_AT, FATE_REACT_AT, EXEC_VANISH_AT, PIN_OFF_EXEC_AT].map((ms) => start + ms);
  }
  if (view.phase === "night") return [...NIGHT_STEPS_BEFORE, NIGHT_HUSH_BEFORE].map((ms) => end - ms);
  return [];
}

/** serverNow 다음에 박자가 바뀌는 시각. 더 없으면 null */
export function nextBeatAt(view: RoomView, serverNow: number): number | null {
  return beatTimesOf(view).find((at) => at > serverNow) ?? null;
}

/** 지금 박자. 이 세 단계와 최후 변론이 아니면 null */
export function daySceneOf(view: RoomView, serverNow: number): DayBeat | null {
  const day = view.day;
  if (day === undefined) return null;
  const end = view.phaseEndsAt;
  const start = sceneStartOf(view);
  const at = start === null ? 0 : serverNow - start;
  if (view.phase === "nomination") {
    if (day.points !== undefined) return { stage: "pointed", ...pointedOf(day.points), focus: at >= POINT_FOCUS_AT, named: at >= POINT_NAME_AT };
    if (day.picked === undefined) return null;
    const left = end === null ? Infinity : end - serverNow;
    const passed = PICK_COUNT_BEFORE.filter((ms) => left <= ms).length;
    return { stage: "pick", hush: left <= PICK_HUSH_BEFORE, ...(passed > 0 ? { count: (4 - passed) as 3 | 2 | 1 } : {}) };
  }
  if (view.phase === "night") {
    const left = end === null ? Infinity : end - serverNow;
    const step = NIGHT_STEPS_BEFORE.filter((ms) => left <= ms).length;
    return step === 0 ? null : { stage: "steps", step, hush: left <= NIGHT_HUSH_BEFORE };
  }
  if (view.phase === "morning") return { stage: "dawn", victim: day.morning?.eliminated !== undefined };
  const seat = view.phase === "execution" ? day.execution?.seat : day.candidate;
  if (seat === undefined) return null;
  if (view.phase === "defense") return { stage: "defense", seat };
  if (view.phase === "verdict") {
    const count = day.verdictCount;
    if (count === undefined) return { stage: "cast", seat, hush: end !== null && end - serverNow <= CAST_HUSH_BEFORE };
    const times = flipTimes(count);
    const shown = flipOrder(count).filter((_, i) => at >= times[i]!);
    const result = at >= FLIP_RESULT_AT;
    return { stage: "flip", seat, shown, left: times.length - shown.length, last: isOneVoteGame(count) && at >= FLIP_LAST_AT && !result, result, passed: count.passed };
  }
  if (view.phase === "execution") {
    const revealed = at >= EXEC_REVEAL_AT;
    const mafia = day.execution?.mafia;
    return {
      stage: "fate",
      seat,
      hush: at >= EXEC_HUSH_AT && !revealed,
      revealed,
      ...(revealed && mafia !== undefined ? { mafia } : {}),
      react: at >= FATE_REACT_AT && at < EXEC_VANISH_AT,
      vanish: at >= EXEC_VANISH_AT,
      dark: at >= PIN_OFF_EXEC_AT,
    };
  }
  return null;
}

/** 지금 이 사람이 눌러야 할 투표가 열려 있나: 지목 고르기 구간이거나, 지목당한 사람이 아닌 사람의 생사 투표 던지기 구간 */
export function voteOpenOf(view: RoomView): boolean {
  const me = view.players.find((p) => p.seat === view.me.seat);
  if (me === undefined || me.alive === false || view.day === undefined) return false;
  if (view.phase === "nomination") return view.day.picked !== undefined;
  return view.phase === "verdict" && view.day.verdictCount === undefined && view.day.candidate !== view.me.seat;
}
