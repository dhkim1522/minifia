// 순수 단계 진행. 시각은 인자 now(호출자인 방 Durable Object 의 서버 시각) 하나뿐이다 —
// 이 파일은 현재 시각을 스스로 읽지 않고, 클라이언트가 보낸 값도 받지 않는다.
// 연결 여부·인원은 보지 않는다: 끊긴 사람을 기다리지 않고 서버 시각대로 진행한다(D-05, D-18). 자리 비움·이탈 탈락은 absence.ts 가 tick 앞에서 처리한다(결정 0130).
//
// 진입 훅 표(ON_ENTER = HOOKS.enter)의 규칙: 어떤 단계에 들어갈 때 일어나야 하는 상태 변화는 이 표에 한 줄로 둔다.
// 훅은 tick 루프 안에서만 부른다 — 알람이 늦어 여러 단계를 한 번에 따라잡아도 중간 단계 훅이 순서대로 모두 돈다.
// 알람 핸들러나 DO 에서 훅을 직접 부르지 않는다. 3·4페이즈도 같은 표에 행을 더한다.
// night: 선택·지난 아침 비움, morning: 판정(난수 사용),
// discussion: 낮 시작 청소(지난 낮의 verdict·execution 과 개인 키), execution: 변론자 탈락(찬반 통과일 때만), ended: winner 기록·방 만료를 진입 + 30분으로 앞당김(endgame.ts).
// 마감 훅(ON_DEADLINE = HOOKS.deadline): 단계 마감 때의 집계·분기 처리. 진입 훅과 같이 tick 루프 안에서만 부른다(결정 0016-2).
// 마감 훅 행: verdict(찬반 집계 → 통과면 nomination, 부결이면 night), nomination(지목 집계 → 최다 한 명이면 defense, 동률·0표면 night). execution·morning(승패면 next ended, 아니면 기본 단계 — 판정은 마감 훅에서만, D-10). ended 공개 마감 뒤에는 같은 방의 대기실로 돌아간다.
// 새 마감 = 이전 마감 + phaseDurationOf(진입 훅 뒤 상태) — 단계 표(PHASE_DEFS) 길이 그대로다.
// 훅이 stay 를 돌려주면 다음 단계로 가지 않고 같은 단계에서 마감만 "이전 마감 + 그 상태의 단계 길이(phaseDurationOf)" 로 옮긴다.
// dayAnnounce: 첫날 답안 공개는 차례마다 같은 단계에 머문다. 공개가 끝나면 기존 낮 시작 분기를 따른다.
// nomination: 순차 지목(결정 0063-1, 22-09 D-12) — 진입 enterNomination, 마감마다 stepNomination 이 같은 단계에 머물며(stay) 다음 마감은 이전 마감 + 그 단계 길이(모이기·차례·사이·끝 알림)다.
// runoff: 동점 결선(결정 0066-4, 판 규칙의 runoff 가 켜졌을 때만) — 지목 집계가 최다 정확히 둘 동점이면 next "runoff". stepRunoff 가 앞머리 → 투표 → 결과를 stay 사슬로 걷고 마지막에 집계(많이 받은 후보면 defense, 동점이면 night).
// 난수는 세 번째 인자로만 받는다 — 방 DO 는 cryptoRandInt, 테스트는 seededRandInt.
// 분기(4페이즈): 마감 훅이 next 를 돌려주면 그 단계로, 없으면 단계 표(PHASE_DEFS)의 기본 next 로 간다. 표는 데이터만 두고 분기는 훅이 정한다.
// 규칙은 상수 RULES 하나이고 훅 표(HOOKS)는 그것으로 한 번 만든다(22-07).
// 기본 다음 단계는 nextPhaseOf(단계) 가 표에서 읽는다 — 낮 시작 발표 다음은 discussion 이다.
// 진입 훅의 세 번째 인자 at 은 진입 시각(= 이전 마감)이다 — 시각을 스스로 읽지 않는 순수 규칙이 "진입 + 30분" 같은 계산을 할 때 쓴다.
import type { PhaseId } from "../protocol";
import { emptyGameCloseAt, nextContinuityAt } from "./continuity";
import { enterDiscussion, phaseDurationOf } from "./discussion";
import { enterEnded, routeAfterExecution, routeAfterMorning } from "./endgame";
import { enterExecution } from "./execution";
import { closeKeyword, routeAfterKeywordPresentation, routeAfterKeywordReveal, routeAfterRoleReveal } from "./keywordAnswer";
import { keywordPresentationOf } from "./keywordPresentation";
import { enterNomination, stepNomination } from "./nomination";
import { stepRunoff } from "./runoff";
import { routeAfterDayAnnounce, stepShowdown } from "./showdown";
import { enterMorning, enterNight } from "./night";
import { PHASE_DEFS, PHASE_INTRO_MS, PHASE_INTRO_SWITCH, nextPhaseOf, phaseHasIntro } from "./phases";
import { resetRoomForLobby } from "./rematch";
import { RULES } from "./ruleset";
import type { RoomState } from "./room";
import { resolveVerdict } from "./verdict";

/** 낮 시작 발표 진입: 일차 +1. 연장은 없다(결정 0017-5). */
export function enterDayAnnounce(state: RoomState): RoomState {
  const previousDay = state.day ?? 0;
  const day = previousDay + 1;
  // 이미 지나간 옛 기록은 그대로 두고 이번에 넘어가는 날부터 현재 표시를 이어 간다.
  if (state.notesCarryFrom === undefined && (state.notes?.length ?? 0) > 0) {
    return { ...state, day, notesCarryFrom: Math.max(1, previousDay) };
  }
  return { ...state, day };
}

/** [0, n) 정수를 돌려주는 난수 함수. roles.ts 의 randInt 와 같은 계약이다. */
export type RandInt = (n: number) => number;

/** 기본값: 난수가 필요한 진입을 난수 없이 부르면 조용히 틀리지 않고 바로 오류를 던진다. */
const NO_RANDOM: RandInt = () => {
  throw new Error("tick: randInt is required for this phase transition");
};

/** 마감 훅의 반환. stay 면 같은 단계에 머물고, next 가 있으면 표의 기본 다음 단계 대신 그 단계로 간다. */
export type DeadlineResult = { state: RoomState; stay: boolean; next?: PhaseId };

/** 진입 훅. at 은 진입 시각(= 이전 마감)이다. 인자를 쓰지 않는 훅은 앞의 둘만 받아도 타입이 맞는다. */
export type EnterHook = (s: RoomState, randInt: RandInt, at: number) => RoomState;

/** 마감 훅. at 은 지난 마감 시각이다(늦게 불려도 실제 호출 시각이 아니다). stay 면 같은 단계에 머문다(지목 차례). 상태만 바꾸고 새 마감은 tick 이 정한다. */
export type DeadlineHook = (s: RoomState, at: number) => DeadlineResult;

/** 진입·마감 훅 표. */
export interface PhaseHooks {
  readonly enter: Partial<Record<PhaseId, EnterHook>>;
  readonly deadline: Partial<Record<PhaseId, DeadlineHook>>;
}

/**
 * 진입·마감 훅 표(상수 RULES 한 벌, 22-07). 낮 시작 발표는 첫날 답안 공개와 마지막 3인 결전 분기도 맡는다.
 * 낮 순서(결정 0089-18): 토론 마감은 표의 기본(verdict) · 찬반 마감 resolveVerdict(통과면 nomination, 부결이면 night) · 지목 진입 enterNomination(순차 지목 차례 만들기) ·
 * 지목 마감 stepNomination(stay 사슬, 끝 알림 뒤 집계 resolveNomination — 최다 한 명이면 defense, 동률·0표면 night) · 변론(유언) 마감은 표의 기본(execution).
 * 규칙이 하나뿐이라 모듈을 읽을 때 한 번 만든다.
 */
const HOOKS: PhaseHooks = {
  enter: {
    dayAnnounce: enterDayAnnounce,
    discussion: enterDiscussion,
    nomination: enterNomination,
    execution: enterExecution,
    night: enterNight,
    // 진입 훅의 둘째·셋째 인자(난수·진입 시각)가 enterMorning 에 들어가지 않게 감싼다.
    morning: (s) => enterMorning(s),
    ended: enterEnded,
  },
  deadline: {
    // 첫날 키워드(D-01·D-29): 방 상태에 keyword 가 없으면 역할 확인 다음이 곧장 낮 시작 발표다. keyword 마감 훅은 closeKeyword(23-06).
    roleReveal: routeAfterRoleReveal,
    // 입력 마감 뒤에는 첫 확정 제출자의 의자부터 답을 한 줄씩 공개한다.
    keyword: closeKeyword,
    dayAnnounce: (s) => routeAfterKeywordPresentation(s) ?? (RULES.showdown ? routeAfterDayAnnounce(s) : { state: s, stay: false }),
    answerReveal: routeAfterKeywordReveal,
    showdown: stepShowdown,
    nomination: stepNomination,
    runoff: stepRunoff,
    verdict: resolveVerdict,
    execution: routeAfterExecution,
    morning: routeAfterMorning,
    ended: (s) => ({ state: resetRoomForLobby(s, true), stay: false, next: "lobby" }),
  },
};

/**
 * 마감이 지난 단계를 다음 단계로 넘긴다. 새 마감은 now 가 아니라 "이전 마감 + 다음 단계 길이" 로 연쇄 계산해,
 * 알람이 늦게 와도 마감이 밀리지 않고 모든 폰이 같은 마감 시각을 받는다(GAME-01).
 * 늦게 불리면 여러 단계를 한 번에 따라잡는다. 바뀐 게 없으면 입력 객체를 그대로 돌려준다.
 */
export function tick(state: RoomState, now: number, randInt: RandInt = NO_RANDOM): RoomState {
  let current = state;
  while (current.phaseEndsAt !== null && now >= current.phaseEndsAt) {
    const deadline = current.phaseEndsAt;
    const onDeadline = HOOKS.deadline[current.phase];
    let closing = current;
    let branch: PhaseId | undefined;
    if (onDeadline !== undefined) {
      const resolved = onDeadline(current, deadline);
      const turnMs = phaseDurationOf(resolved.state) ?? PHASE_DEFS[current.phase].durationMs;
      if (resolved.stay && turnMs !== null) {
        const { phaseStartsAt: _intro, phaseSkipVotes: _skip, earlyFrom: _early, ...turn } = resolved.state;
        current = { ...turn, phaseEndsAt: deadline + turnMs };
        continue;
      }
      closing = resolved.state;
      branch = resolved.next;
    }
    // 마감 훅의 분기가 먼저고, 없으면 표의 기본 다음 단계다.
    const next = branch ?? nextPhaseOf(closing.phase);
    if (next === null) break;
    current = enterPhase(closing, next, deadline, now, randInt);
  }
  return current;
}

/** 단계 하나로 들어간다: 이전 단계의 임시 키를 지우고 진입 훅을 부른 뒤 마감을 정한다. deadline 은 들어가는 시각이다. */
export function enterPhase(closing: RoomState, next: PhaseId, deadline: number, now: number, randInt: RandInt = NO_RANDOM): RoomState {
  const duration = PHASE_DEFS[next].durationMs;
  const { phaseStartsAt: _intro, phaseSkipVotes: _skip, earlyFrom: _early, ...previousPhase } = closing;
  const entered: RoomState = {
    ...previousPhase,
    phase: next,
    phaseEndsAt: duration === null ? null : deadline + duration,
  };
  const hook = HOOKS.enter[next];
  const hooked = hook ? hook(entered, randInt, next === "ended" ? now : deadline) : entered;
  // 진입 훅이 만든 상태(공개 단계의 표)로 길이를 구해 마감을 다시 정한다. 훅 입력의 임시 마감은 표 값이다.
  const length = phaseDurationOf(hooked);
  const intro = PHASE_INTRO_SWITCH.on && length !== null && phaseHasIntro(next, keywordPresentationOf(hooked) !== undefined);
  // 늦은 알람에서도 결과가 저장·방송되기 전에 공개 시간을 건너뛰지 않는다.
  const startsAt = next === "ended" ? now : intro ? deadline + PHASE_INTRO_MS : deadline;
  return {
    ...hooked,
    ...(intro ? { phaseStartsAt: startsAt } : {}),
    phaseEndsAt: length === null ? null : startsAt + length,
  };
}

/** DO 알람 하나로 단계 마감과 방 만료, 방장 이양·로비 정리 마감(continuity)을 함께 다룬다. */
export function nextWakeAt(state: RoomState): number {
  // 버려진 게임 방 닫기(결정 0076)도 같은 알람에 합친다.
  return Math.min(state.phaseEndsAt ?? Number.POSITIVE_INFINITY, state.expiresAt, nextContinuityAt(state), emptyGameCloseAt(state));
}
