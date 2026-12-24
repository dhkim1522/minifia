// 낮의 긴장 구간에서 사람들이 어디를 보고 어떤 얼굴을 하는지(결정 0130, 개편 계획 3-1~3-4·3-7). 순수 모듈.
// 얼굴과 시선은 서버가 모두에게 공개한 값(누가 지목됐는지, 살았는지, 마피아였는지)으로만 정한다 —
// 역할·개인 선택·아직 공개되지 않은 표는 읽지 않는다. 얼굴이 누구의 정체나 표를 귀띔하면 안 된다.
import { DAWN_REACT_AT, FATE_REACT_AT, FLIP_RESULT_AT, PICK_COUNT_BEFORE, PICK_HUSH_BEFORE, POINT_FOCUS_AT } from "../../shared/game/beats";
import { EXEC_HUSH_AT, EXEC_REVEAL_AT, EXEC_VANISH_AT } from "../../shared/game/phases";
import { isAlive } from "../../shared/game/alive";
import type { RoomView } from "../../shared/protocol";
import { pointedOf, sceneStartOf } from "../game/dayScene";
import type { KnownFaceId } from "./characterData";
import { shotsOf, type Shot } from "./shots";

export interface Reaction {
  /** 이 얼굴이 시작되는 서버 시각 */
  at: number;
  /** 가운데 선 사람(지목당한 사람·처형되는 사람) */
  seat?: number;
  /** 그 사람의 얼굴 */
  face?: KnownFaceId;
  /** 나머지 사람의 얼굴. 여러 개면 좌석 번호 순서로 돌아가며 갖는다 */
  others: readonly KnownFaceId[];
  /** 나머지 사람이 가운데 선 사람을 본다 */
  watch: boolean;
}

/** 이 구간의 얼굴 목록(시각 오름차순). 낮의 긴장 구간이 아니면 빈 배열 */
export function reactionsOf(view: RoomView): Reaction[] {
  const day = view.day;
  const end = view.phaseEndsAt;
  const start = sceneStartOf(view) ?? view.phaseStartsAt ?? null;
  if (day === undefined || end === null || start === null) return [];
  if (view.phase === "nomination") {
    if (day.points === undefined) {
      if (day.picked === undefined) return [];
      return [
        { at: start, others: ["base", "sus"], watch: false },
        { at: end - PICK_COUNT_BEFORE[0]!, others: ["base"], watch: false },
        { at: end - PICK_HUSH_BEFORE, others: ["surprise"], watch: false },
      ];
    }
    const { seat } = pointedOf(day.points);
    if (seat === undefined) return [{ at: start, others: ["angry", "sus"], watch: false }];
    return [
      { at: start, seat, face: "surprise", others: ["angry", "sus"], watch: false },
      { at: start + POINT_FOCUS_AT, seat, face: "surprise", others: ["angry", "sus"], watch: true },
    ];
  }
  if (view.phase === "execution") {
    const seat = day.execution?.seat;
    if (seat === undefined) return [];
    const mafia = day.execution?.mafia === true;
    return [
      { at: start, seat, face: "cry", others: ["sus"], watch: true },
      { at: start + EXEC_HUSH_AT, seat, face: "surprise", others: ["base"], watch: true },
      { at: start + EXEC_REVEAL_AT, seat, face: mafia ? "angry" : "cry", others: ["surprise"], watch: true },
      { at: start + FATE_REACT_AT + 600, seat, face: mafia ? "angry" : "cry", others: mafia ? ["happy", "surprise"] : ["cry", "surprise"], watch: true },
      { at: start + EXEC_VANISH_AT, others: mafia ? ["happy", "base"] : ["cry", "sus"], watch: true, seat },
    ];
  }
  if (view.phase === "morning") {
    const gone = day.morning?.eliminated;
    if (gone === undefined) return [{ at: start, others: ["happy", "base"], watch: false }];
    return [
      { at: start, seat: gone, others: ["surprise"], watch: true },
      { at: start + DAWN_REACT_AT, seat: gone, others: ["surprise", "cry"], watch: true },
    ];
  }
  const seat = day.candidate;
  if (seat === undefined) return [];
  if (view.phase === "defense") return [{ at: start, seat, face: "surprise", others: ["sus", "base"], watch: true }];
  if (view.phase !== "verdict") return [];
  if (day.verdictCount === undefined) return [{ at: start, seat, face: "cry", others: ["sus", "base"], watch: true }];
  return [
    { at: start, seat, face: "surprise", others: ["base", "sus"], watch: true },
    { at: start + FLIP_RESULT_AT, seat, face: day.verdictCount.passed ? "cry" : "happy", others: day.verdictCount.passed ? ["base"] : ["sus", "surprise"], watch: true },
  ];
}

/** 서버 시각 serverNow 의 얼굴. 아직 첫 얼굴 전이면 null(평소 얼굴) */
export function reactionNow(list: readonly Reaction[], serverNow: number): Reaction | null {
  return list.reduce<Reaction | null>((now, reaction) => reaction.at <= serverNow ? reaction : now, null);
}

/** 그 순간 이 좌석의 얼굴. 없으면 평소 얼굴 */
export function faceOf(reaction: Reaction | null, seat: number): KnownFaceId {
  if (reaction === null) return "base";
  if (seat === reaction.seat) return reaction.face ?? "base";
  return reaction.others[seat % reaction.others.length] ?? "base";
}

/** 정체 공개·아침에 얼굴을 비출 남은 사람 둘. 떠난 사람의 맞은편부터 좌석 번호로 고른다 — 누구에게나 같은 두 사람이다 */
export function reactorsOf(view: RoomView): number[] {
  const seat = view.phase === "execution" ? view.day?.execution?.seat : view.phase === "morning" ? view.day?.morning?.eliminated : undefined;
  if (seat === undefined) return [];
  const living = view.players.filter((p) => isAlive(p) && p.seat !== seat).map((p) => p.seat).sort((a, b) => a - b);
  if (living.length === 0) return [];
  const from = living.findIndex((s) => s > seat);
  const base = from < 0 ? 0 : from;
  const pick = (step: number): number => living[(base + step) % living.length]!;
  const first = pick(Math.floor(living.length / 2));
  const second = pick(Math.floor(living.length / 2) + 1);
  return first === second ? [first] : [first, second];
}

/** 낮의 긴장 구간에서 장면에 더하는 구도와 얼굴. 그 밖의 단계에서는 아무것도 더하지 않는다 */
export function dayFilmOf(view: RoomView): { shots?: Shot[]; reactions?: Reaction[] } {
  const shots = shotsOf(view, reactorsOf(view));
  const reactions = reactionsOf(view);
  return { ...(shots.length > 0 ? { shots } : {}), ...(reactions.length > 0 ? { reactions } : {}) };
}
