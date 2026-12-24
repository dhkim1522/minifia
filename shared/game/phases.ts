// 단계 정의 표. 코드 분기 대신 데이터 한 곳에 둔다(roles.ts 의 ROLE_TABLE 과 같은 원칙) —
// 이후 페이즈는 이 표에 행을 더하는 방식으로만 단계를 늘린다(D-01).
// 역할 확인(roleReveal) 뒤에는 낮 단계(dayAnnounce → discussion)가 돈다. 순차 주장 단계는 7페이즈에서 없어졌다(CHAT-06).
// 낮 시작 발표 다음은 곧바로 토론이다(22페이즈 D-04 — 심부름 단계가 없어졌다). 기본 다음 단계는 nextPhaseOf 가 표에서 읽는다.
// 낮 흐름(결정 0130-1): discussion → nomination(동시 지목) → defense(최후 변론) → verdict(생사 투표) → execution(정체 공개) → night → morning → dayAnnounce.
// 승패가 나면 execution·morning 의 마감에서 결과 공개(ended)로 간다.
// 지목 동률·0표와 생사 투표 부결은 처형 없이 night 다(afterDayOf). 동점 결선 runoff(0066-4)·마지막 3인 결전 showdown(0066-5)은
// 판 규칙(ruleset.ts 의 RULES)이 켜졌을 때만 돈다(둘 다 꺼짐). 분기는 tick.ts 의 ON_DEADLINE 이
// next 로 정한다 — 이 표의 next 는 "기본 다음 단계" 데이터일 뿐이다.
// 단계 길이는 이 파일 한 곳에서만 정한다(6페이즈 플레이테스트가 여기만 고친다).
// 표는 데이터만 둔다 — 진입 전이(훅)는 tick.ts 의 ON_ENTER 표에 있다.
import type { PhaseId } from "../protocol";

export const PHASE_INTRO_MS = 1_200;
/** 서버에서 켜고, 이전 시간표를 검증하는 시험 fixture에서만 끈다. */
export const PHASE_INTRO_SWITCH = { on: true };

export function phaseHasIntro(phase: PhaseId, presentingAnswer: boolean): boolean {
  return phase === "roleReveal" || phase === "keyword" || phase === "discussion" ||
    phase === "verdict" || phase === "nomination" || phase === "defense" ||
    phase === "night" || phase === "showdown" || (phase === "dayAnnounce" && presentingAnswer);
}

export function phaseIntroActive(phaseStartsAt: number | undefined, now: number): boolean {
  return phaseStartsAt !== undefined && now < phaseStartsAt;
}

export interface PhaseDef {
  /** 단계 길이(ms). null 이면 시간으로 끝나지 않는다. */
  durationMs: number | null;
  /** 마감이 지나면 넘어갈 단계. null 이면 거기서 멈춘다. */
  next: PhaseId | null;
  /** 이 단계의 뷰에 그 플레이어 본인의 역할을 싣는지. */
  revealsOwnRole: boolean;
}

export const ASSIGNING_MS = 3_000;
export const ROLE_REVEAL_MS = 15_000;
// 제시어가 보이는 순간부터 단서를 입력할 수 있다.
export const KEYWORD_MS = 35_000;
export const FIRST_ANSWER_TURN_MS = 5_000; // 첫날 원탁에서 한 사람의 답을 공개하는 시간
export const FIRST_ANSWER_PAIR_MS = 7_000; // 두 사람의 답을 함께 공개하는 시간
export const ANSWER_PAIR_MIN_PLAYERS = 6; // 이 인원부터 옆자리 두 명씩 묶는다(결정 0134)
// 첫날 정답 공개 단계(D-02, P23-20): 처형 뒤(또는 처형 없는 첫날 뒤) 밤 직전 12초. 처형이 없으면 "처형 없음" 큰 글 1.4초가 앞에 붙는다(D-22). 시간은 참고 목표라 연출을 줄이는 근거로 쓰지 않는다.
export const ANSWER_REVEAL_MS = 12_000;
export const NO_EXECUTION_MS = 1_400; // 처형 없음 큰 글 시간 — src/game/dayView.ts 의 ANNOUNCE_NOEXEC_MS 가 같은 값을 쓴다(23-07)
export const DAY_ANNOUNCE_MS = 2_000; // D-20
export const DISCUSSION_MS = 90_000; // 낮 토론 기본 마감. 전원 동의로 일찍 끝날 수 있다.
export const NIGHT_MS = 30_000; // NIGHT-05
// 아침 기본 길이 — 무사·구출·미선택(NIGHT-06, 결정 0061-13). 탈락이 있으면 morningMsOf(discussion.ts)가 아래 가산을 더한다.
export const MORNING_MS = 5_000;
export const MORNING_VICTIM_MS = 2_000; // 탈락 발표(MORN-04)
export const MORNING_WILL_MS = 2_000; // 피해자 유언이 비어 있지 않을 때
export const MORNING_NOTE_MS = 2_000; // 마피아 쪽지가 비어 있지 않을 때(탈락한 밤에만 남는다)
export const MORNING_MAX_MS = 16_000; // 아침 길이 상한 — 결정 0079(A3) · 흔적 카드가 두 줄이 되어 3→5초, 상한 15→16초 (시간은 참고 목표)
// 낮 심판의 시간표(결정 0130, 앞머리 PHASE_INTRO_MS 는 별도). 서버 마감·화면 연출·소리가 모두 이 값에서 나온다.
export const POINT_PICK_MS = 7_300; // 동시 지목: 고르는 시간
export const POINT_REVEAL_MS = 6_500; // 동시 지목: 모두가 한꺼번에 가리키고 지목당한 사람을 비추는 시간
export const POINT_COUNTDOWN_MS = 2_500; // 전원이 고르면 남기는 시간 — 셋·둘·하나가 온전히 울린다
export const DEFENSE_MS = 15_000; // 최후 변론: 지목당한 사람만 말한다
export const VERDICT_CAST_MS = 6_300; // 생사 투표: 던지는 시간
export const VERDICT_REVEAL_MS = 7_500; // 생사 투표: 한 표씩 뒤집어 결과까지(처형)
export const VERDICT_SPARED_MS = 12_200; // 살아난 날은 "살았다" 를 보여 줄 시간이 더 붙는다
export const EXECUTION_MS = 11_500; // 처형: 얼굴·심장 → 정적 → 정체 공개 → 반응 → 사라짐
export const EXEC_HUSH_AT = 3_050; // 처형 단계 안에서 모든 소리가 멎는 시각
export const EXEC_REVEAL_AT = 4_000; // 마피아였는지 드러나는 시각
export const EXEC_VANISH_AT = 9_200; // 처형된 사람이 먼지로 사라지기 시작하는 시각
export const EXEC_TAIL_MS = 600; // 핀·콘이 꺼지고 줌이 1 로 돌아오는 꼬리
/** 핀·콘·어둡게 막이 꺼지는 시각(처형 진입 기준 ms) */
export const PIN_OFF_EXEC_AT = EXECUTION_MS - EXEC_TAIL_MS;

// 동점 결선(결정 0066-4). 앞머리 → 투표 → 결과가 서버 시각 사슬이다. 플레이테스트 뒤 이 세 줄만 고친다.
export const RUNOFF_INTRO_MS = 1_000; // 결정 0066-4 · 플레이테스트 뒤 이 줄만 고친다 — 후보 둘이 무대에 서는 앞머리
export const RUNOFF_VOTE_MS = 5_000; // 결정 0066-4 · 플레이테스트 뒤 이 줄만 고친다 — 후보가 아닌 산 사람이 둘 중 하나를 고르는 창
export const RUNOFF_END_MS = 1_500; // 결정 0066-4 · 플레이테스트 뒤 이 줄만 고친다 — 득표 수를 보여 주는 결과

// 마지막 3인 결전(결정 0066-5). 모이기 → 세 사람이 차례로 한마디 → 셋이 동시에 한 명 지목 → 동시 공개가 서버 시각 사슬이다. 플레이테스트 뒤 이 네 줄만 고친다.
export const SHOWDOWN_GATHER_MS = 2_000; // 결정 0066-5 · 플레이테스트 뒤 이 줄만 고친다 — 셋이 무대에 모이는 앞머리
export const SHOWDOWN_TURN_MS = 8_000; // 결정 0066-5 · 플레이테스트 뒤 이 줄만 고친다 — 한 사람의 '마지막 한마디' 차례(못 하면 말없이 넘어감)
export const SHOWDOWN_POINT_MS = 8_000; // 결정 0066-5 · 플레이테스트 뒤 이 줄만 고친다 — 셋이 동시에 한 명을 지목하는 창
export const SHOWDOWN_REVEAL_MS = 1_500; // 결정 0066-5 · 플레이테스트 뒤 이 줄만 고친다 — 누가 누구를 지목했는지 동시 공개

export const PHASE_DEFS: Readonly<Record<PhaseId, PhaseDef>> = Object.freeze({
  lobby: Object.freeze({ durationMs: null, next: null, revealsOwnRole: false }), // start 로만 나간다
  assigning: Object.freeze({ durationMs: ASSIGNING_MS, next: "roleReveal", revealsOwnRole: false }),
  // 역할 확인 다음은 keyword(D-01). 방 상태에 keyword 가 없으면 마감 훅(routeAfterRoleReveal, keywordAnswer.ts)이 곧장 dayAnnounce 로 보낸다(D-29).
  roleReveal: Object.freeze({ durationMs: ROLE_REVEAL_MS, next: "keyword", revealsOwnRole: true }),
  keyword: Object.freeze({ durationMs: KEYWORD_MS, next: "dayAnnounce", revealsOwnRole: true }), // 첫날만 — 걷기·채팅·몸동작 없는 조용히 쓰는 시간
  dayAnnounce: Object.freeze({ durationMs: DAY_ANNOUNCE_MS, next: "discussion", revealsOwnRole: true }),
  discussion: Object.freeze({ durationMs: DISCUSSION_MS, next: "nomination", revealsOwnRole: true }),
  defense: Object.freeze({ durationMs: DEFENSE_MS, next: "verdict", revealsOwnRole: true }),
  execution: Object.freeze({ durationMs: EXECUTION_MS, next: "night", revealsOwnRole: true }),
  // 첫날만. 발표 뒤 공개는 마감 훅에서 토론으로, 이미 첫날 토론 이후였던 이전 판은 밤으로 이어진다.
  answerReveal: Object.freeze({ durationMs: ANSWER_REVEAL_MS, next: "night", revealsOwnRole: true }),
  night: Object.freeze({ durationMs: NIGHT_MS, next: "morning", revealsOwnRole: true }),
  morning: Object.freeze({ durationMs: MORNING_MS, next: "dayAnnounce", revealsOwnRole: true }),
  // 마감이 없다. 방장이 한 판 더나 대기실을 누를 때까지 결과를 둔다(결정 0132). 빈 방은 ENDED_ROOM_TTL_MS 가 닫는다.
  ended: Object.freeze({ durationMs: null, next: null, revealsOwnRole: true }),
  // 동시 지목. 진입 길이 = 고르기, 공개 구간 길이는 nominationStepMs. 동률·0표면 훅이 night 로
  nomination: Object.freeze({ durationMs: POINT_PICK_MS, next: "defense", revealsOwnRole: true }),
  runoff: Object.freeze({ durationMs: RUNOFF_INTRO_MS, next: "defense", revealsOwnRole: true }), // 지목 동점(최다 정확히 둘) 결선 — 진입 길이 = 앞머리, 그 뒤 길이는 runoffStepMs. 결선도 동점이면 훅이 night 로
  showdown: Object.freeze({ durationMs: SHOWDOWN_GATHER_MS, next: "night", revealsOwnRole: true }), // 마지막 3인 결전 — 진입 길이 = 모이기, 그 뒤 길이는 showdownStepMs. 2표 이상이면 훅이 execution 으로
  // 생사 투표. 진입 길이 = 던지기, 공개 구간 길이는 verdictStepMs. 부결이면 훅이 night 로
  verdict: Object.freeze({ durationMs: VERDICT_CAST_MS, next: "execution", revealsOwnRole: true }),
});

/**
 * 기본 다음 단계. 단계 표(PHASE_DEFS)의 next 그대로다 — roleReveal → dayAnnounce → discussion … execution → night → morning → dayAnnounce(첫날 키워드 판의 execution·처형 없는 낮 뒤에는 훅이 answerReveal 을 끼운다).
 * 마감 훅이 돌려준 분기(next)가 이 값보다 먼저다(tick.ts). 처형이 없는 낮의 다음 단계는 훅이 afterDayOf 로 정한다.
 */
export function nextPhaseOf(phase: PhaseId): PhaseId | null {
  return PHASE_DEFS[phase].next;
}

/**
 * 첫날 키워드가 있고 아직 공개하지 않은 방인지 확인한다.
 */
export function firstDayAnswerPending(state: { day?: number; keyword?: unknown; keywordReveal?: unknown }): boolean {
  return state.keyword !== undefined && state.keywordReveal === undefined && (state.day ?? 1) === 1;
}

/**
 * 처형 없이 끝난 낮은 밤으로 간다. 배포 전에 이미 첫날 토론에 들어간 판 중 제시어가 아직 열리지 않은 판만 늦게 공개한다.
 */
export function afterDayOf(state: Parameters<typeof firstDayAnswerPending>[0]): PhaseId {
  return firstDayAnswerPending(state) ? "answerReveal" : "night";
}
