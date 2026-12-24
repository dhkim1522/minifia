// 서버 내부 방 상태와 순수 전이 함수. 이 타입은 클라이언트로 보내지 않는다 — 공개 모양은 view.ts 의 buildView 가 만든다.
// 모든 함수는 새 객체를 돌려주고 입력을 바꾸지 않는다. DOM·workerd 전용 API 를 쓰지 않는다(앱·워커 두 tsconfig 에 모두 들어감).
import { validateNickname } from "../nickname";
import { MAX_PLAYERS, MIN_PLAYERS } from "../protocol";
import type { MapChoice, MapId } from "../protocol";
import type {
  AssassinationRecord,
  BadgeId,
  ExecutionView,
  GameWinner,
  InvestigationRecord,
  MorningView,
  OutfitId,
  PhaseId,
  PointLine,
  TreatmentRecord,
  VoteLogEntry,
} from "../protocol";
import { testFeaturesEnabled } from "../testMode";
import type { BotPlan } from "./bots";
import { isAlive } from "./alive";
import type { AnimalId } from "./animals";
import { pickFreeAnimal } from "./animalRoster";
import { hostSuccessor } from "./continuity";
import { phaseDurationOf } from "./discussion";
import { barChairAssignment } from "./map";
import { ROOM_MAP_ID } from "./maps";
import { enterNight } from "./night";
import { enterNomination } from "./nomination";
import type { NoteRow } from "./postit";
import { afterDayOf, ASSIGNING_MS, DAY_ANNOUNCE_MS, DISCUSSION_MS, NOMINATION_GATHER_MS, PHASE_INTRO_MS, PHASE_INTRO_SWITCH, phaseHasIntro } from "./phases";
import { assignRoles, giveRoleTo, rolesInPlay } from "./roles";
import { REMATCH_PLAYER_KEYS, REMATCH_ROOM_KEYS, benchAsPlayers } from "./rematch";
import { RULES } from "./ruleset";
import type { RoleId } from "./roles";

export const ROOM_TTL_MS = 3 * 60 * 60 * 1000;
/** 만든 뒤 아무도 접속(hello)하지 않은 방의 수명. 방 만들기 HTTP 를 쏟아부어 4자리 코드를 말리는 공격의 효과를 줄인다(WR-05). */
export const UNCONNECTED_ROOM_TTL_MS = 10 * 60 * 1000;

/** 밤 기록 한 줄(판 요약 재료, D-27): 그 밤 마피아 팀의 최종 지목 seat(없으면 키 없음)과 그 사람이 죽었는지. */
export interface NightLogEntry {
  n: number;
  target?: number;
  died: boolean;
}

export interface Player {
  roleReady?: true;
  id: string;
  token: string;
  seat: number;
  nickname: string;
  nicknameKey: string;
  joinSeq: number;
  connected: boolean;
  connId: string | null;
  animal?: AnimalId;
  /** 시작할 때 서버가 나눠 준 역할. 대기실에서는 없다. 뷰에는 본인에게만, 정해진 단계에서만 실린다(view.ts). */
  role?: RoleId;
  // ---- 2페이즈 낮 토론 상태. 모두 optional — 저장된 옛 방도 읽히고(everConnected? 선례), 읽는 쪽이 기본값을 쥔다. ----
  /** 3페이즈가 탈락 때 false 로 만든다. 없으면 생존으로 본다. */
  alive?: boolean;
  // ---- 3페이즈 밤 상태(타입만 — 쓰는 코드는 03-03·03-04). 모두 optional — 옛 방도 읽힌다. ----
  /** 이번 밤 고른 대상 seat — enterNight 가 비우고 enterMorning 이 쓰고 지운다. 뷰에는 본인(과 관전)에게만 실린다. */
  nightPick?: number;
  nightDone?: true;
  /** 경찰만 누적하는 수사 기록 — 뷰에는 경찰 본인에게만 실린다. */
  investigations?: InvestigationRecord[];
  /** 마피아 팀 암살일지의 사본 — 밤 시작 때 살아 있던 마피아 각자에게 같은 줄이 쌓인다. 뷰에는 그 마피아 본인에게만 실린다. */
  assassinations?: AssassinationRecord[];
  /** 의사 본인의 치료일지 — 뷰에는 그 의사 본인에게만 실린다. */
  treatments?: TreatmentRecord[];
  // 옛 처형 여부·후보 선택 개인 표 키(execVote·candidateVote)는 08-21 에 지웠다. 옛 저장 방의 잔재는 08-22 정규화가 지운다.
  // ---- 8페이즈 낮 처형 상태(결정 0060). 서버 전용이고 어떤 view 에도 이 키로 실리지 않는다. 모두 optional. ----
  /** 지목 단계에서 가리킨 seat. 마감 훅(resolveNomination)이 키째 지우고 enterDiscussion 이 한 번 더 지운다. 취소는 없다. */
  nominate?: number;
  /** 찬반 단계의 본인 찬반(찬성 true). 집계 직후 resolveVerdict 가 키째 지우고 enterDiscussion 이 한 번 더 지운다 — 익명을 데이터가 없다는 사실로 지킨다. */
  verdictVote?: boolean;
  /** 서버 전용(결정 0066-4). 동점 결선에서 본인이 고른 후보 좌석. castRunoffVote 가 쓰고 resolveRunoff·enterDiscussion 이 키째 지운다. 마감 전에는 본인 view(me.ballot)로만 간다. */
  runoffVote?: number;
  /** 서버 전용(결정 0066-5). 마지막 3인 동시 지목에서 고른 대상 좌석. resolveShowdown·enterDiscussion 이 키째 지운다. 마감 전에는 본인 me.ballot 에만 간다. */
  showdownPick?: number;
  /** 토론 끝내기를 누른 표시. 누르면 true, 취소하면 키째 지운다. 누가 눌렀는지는 서버 전용이고 enterDiscussion 이 다음 낮 시작에 지운다. */
  endVote?: true;
  /** 서버 전용(결정 0061-10). 본인이 남긴 유언 — saveWill(09-12)만 쓰고, 사후에도 바꿀 수 없다. 아침에 서버가 채팅 카드로 만들어 보내며 view 의 me.will 로 산 본인에게만 간다. */
  will?: string;
  /** 서버 전용(23-06, D-07). 키워드 단계에서 쓰던 글(초안) — submitAnswer 가 쓰고 closeKeyword 가 마감에 지운다. 어떤 view 에도 이 키로 실리지 않고 본인 me.answer 로만 간다. */
  answerDraft?: string;
  /** 공개 직업 주장(결정 0066-1). setBadge 만 쓴다. 실제 역할과 무관한 값이고 view 에는 산 사람 것만 players[].badge 로 실린다. */
  badge?: BadgeId;
  /** 로비 의상(결정 D-6). setLook 만 쓴다. 사람이 고른 공개 값이고 역할과 무관하다. 없으면 기본 coat 로 읽고, 게임 시작·테스트 방 되돌리기 뒤에도 남는다. */
  look?: OutfitId;
  /** 직업을 건 뒤 다른 값으로 바꾼 적이 있음(결정 0066-1, O-1). 한 번 켜지면 판이 끝날 때까지 끄지 않는다. 이전 값은 어디에도 없다. */
  badgeSwapped?: true;
  /** 서버 전용(O-20, 결정 0066-1). 확정 변경마다 {n: 일차, v: 새 값}. 어떤 view 에도 싣지 않는다 — 11페이즈 결과 화면 입력. */
  badgeLog?: Array<{ n: number; v: BadgeId }>;
  /**
   * 서버 전용(결정 0024). 테스트 방 서버 봇 표시 — 토큰은 빈 문자열, connId 는 null, connected 는 true 로 고정이고
   * 소켓이 없다. view·미리보기·어떤 프레임에도 싣지 않는다(허용 목록 리터럴이라 저절로 빠진다).
   */
  isBot?: true;
  /** 서버 전용(결정 D-17·D-18, L43). 마지막 소켓이 끊긴 시각(ms) — detachConnection(now 를 받을 때)이 쓰고 attachConnection 이 키째 지운다. 방장 이양·로비 정리의 입력이며 어떤 view·프레임에도 싣지 않는다. */
  disconnectedAt?: number;
  /** 서버 전용(결정 D-14, L43). 결과 단계에서 나간 사람 — leaveRoom 만 쓴다. 명단은 그대로 두고 다시 하기(11-08)가 걷어 간다. 어떤 view·프레임에도 싣지 않는다. */
  left?: true;
  /** 서버 전용(결정 0130). 게임 중 끊긴 지 AWAY_MS 가 지난 사람 — absence.ts 만 쓰고 attachConnection 이 키째 지운다. 일찍 넘어가기·건너뛰기 동의·마피아 합의·표의 분모에서 빠진다. */
  away?: true;
  /** 판을 떠나 탈락한 사람(결정 0130) — 끊긴 지 DROP_MS 가 지났거나 게임 중에 나갔다. 공개 값(view players[].gone)이고 역할의 함수가 아니다. */
  gone?: true;
  /** 다시 하기 준비(결정 D-12, 11-08). 결과 단계의 손님이 토글하는 불리언 하나(true 일 때만 키가 있다). 값은 공개(view players[].ready)이고 끊기면 키째 지운다. 방장·봇은 이 키 없이도 준비로 센다(rematch.isReady). */
  ready?: true;
  /** 쉬었다가 결과 단계에 합류한 사람(결정 D-13, 11-08). 역할이 없고 결과 명단·칭호에서 빠진다. 공개(view players[].sat). */
  sat?: true;
}

/**
 * 서버 전용(결정 0063-1). 지목 차례 진행. enterNomination 이 만들고 resolveNomination·enterDiscussion 이 지운다.
 * 공개 모양은 view 의 day.turn(필드별 복사). i: -1 모이는 중 · 0..order.length-1 차례 · order.length 끝 알림.
 */
export interface PickTurn {
  /** 차례 순서 — 지목 시작 때 산 사람 좌석 오름차순(결정 0063-4). */
  order: number[];
  i: number;
  /** 이번 차례 마감(차례 중에만). */
  endsAt?: number;
  /** 이번 차례가 확정된 시각(지목했거나 기권 처리됨). */
  doneAt?: number;
  /** 시간 안에 못 골라 기권으로 확정됐다. */
  skip?: true;
}

/**
 * 서버 전용(결정 0066-4). 동점 결선 진행. resolveNomination(startRunoff)이 만들고 resolveRunoff·enterDiscussion 이 지운다.
 * cand: 후보 좌석 둘(낮은 좌석부터) · step: 0 앞머리, 1 투표, 2 결과 · tally: step 2 에서 후보 순서 득표 수.
 */
export interface RunoffState {
  cand: [number, number];
  step: 0 | 1 | 2;
  tally?: [number, number];
}

/**
 * 서버 전용(결정 0066-5). 마지막 3인 결전 진행. startShowdown 이 만들고 resolveShowdown·enterDiscussion 이 지운다.
 * order: 산 세 사람 좌석 오름차순 · i: -1 모이기, 0..2 한마디 차례, 3 동시 지목, 4 공개 · endsAt: 차례·지목 창 마감 · doneAt/skip/word: 한마디 확정 · points: i 4 에서 확정된 공개 지목 줄.
 */
export interface ShowdownState {
  order: number[];
  i: number;
  endsAt?: number;
  doneAt?: number;
  skip?: true;
  word?: string;
  points?: PointLine[];
}

/** 서버 전용(결정 0066-2, O-20). 귓속말 본문 보관 한 줄 — 판이 끝날 때까지 쌓이고 어떤 view·프레임에도 싣지 않는다(11페이즈 공개 입력). */
export interface WhisperRecord {
  /** 일차. */
  n: number;
  from: number;
  to: number;
  text: string;
  at: number;
}

export interface RoomState {
  code: string;
  createdAt: number;
  expiresAt: number;
  /**
   * false 면 아직 아무도 접속한 적이 없다 — 만료가 UNCONNECTED_ROOM_TTL_MS 로 짧고 첫 attachConnection 이 늘린다.
   * 이 필드가 없는 옛 상태(이미 살아 있던 방)는 접속한 것으로 본다.
   */
  everConnected?: boolean;
  phase: PhaseId;
  phaseEndsAt: number | null;
  /** 화면 안내가 끝나고 해당 단계의 입력과 시간이 시작되는 서버 시각. */
  phaseStartsAt?: number;
  /** 현재 단계나 차례의 건너뛰기에 동의한 참가자의 내부 ID. 차례 또는 단계가 바뀌면 비운다. */
  phaseSkipVotes?: string[];
  /** 일차(1부터). dayAnnounce 진입 때 tick 의 진입 훅이 올린다. 없으면 아직 낮이 시작되지 않았다. 뷰에는 DayView.n 으로 실린다. */
  day?: number;
  /** 판 번호(1부터, 결정 D-26). 다시 하기(11-08)가 올린다. 없으면 1 — 옛 저장 방은 읽는 쪽 기본값(roundOf)으로 읽는다. 단계 키 '판:일차:단계'의 앞 부분이고 view.round 로 실린다. */
  round?: number;
  /** 지난밤 결과 한 곳 — enterMorning 이 쓰고 enterNight 가 지운다. 없으면 아직 아침이 오지 않았다(3페이즈, 모두 optional). */
  morning?: MorningView;
  /** 서버 전용(결정 0061-9). 이번 밤 마피아가 남긴 쪽지 — saveNote(09-12)가 쓰고 enterMorning(탈락 없는 밤)·enterNight 가 키째 지운다. 구출·무효 밤의 쪽지는 폐기된다. */
  nightNote?: string;
  /** 서버 전용(결정 0061-14). 암살 현장 분필 자국(고정소수점) — 방 DO 가 채우고 enterNight 가 지운다(09-14). */
  chalk?: { x: number; z: number };
  // ---- 4페이즈 처형·승패 상태(결정 0034). 모두 optional 이고 서버 전용이다. 뷰에는 허용 목록으로만 실린다. ----
  /** 이번 낮 찬반 결과(분기 근거). resolveVerdict 가 쓰고 enterDiscussion 이 지운다. */
  verdict?: {
    passed: boolean;
    candidate?: number;
  };
  /** 날짜별 서버 저장 투표 기록(D-08, 22-12 D-25: 개인 선택 없음, view 에도 없다). resolveNomination 이 줄을 더하고 resolveVerdict 가 채우며 판 내내 쌓인다. */
  voteLog?: VoteLogEntry[];
  /** 처형 발표(seat·문구). enterDiscussion 이 지운다. */
  execution?: ExecutionView;
  /** 밤별 지목·사망 기록(판 요약 재료). 서버 전용이고 종료 전에는 어디에도 싣지 않는다. */
  nightLog?: NightLogEntry[];
  /** 승리 팀 — 종료 진입 때 기록한다. */
  winner?: GameWinner;
  /** 서버 전용(결정 0066-2, O-20). 귓속말 본문 — sendWhisper 만 쓴다. 채팅 보관 상한(all 100줄)에 밀리지 않는다. 어떤 view 에도 싣지 않는다. */
  whispers?: WhisperRecord[];
  /** 서버 전용 이름(결정 0089-10, 24 D-01·D-06·D-07). 의심 포스트잇 — stickNote 만 쓴다. view 는 day.suspects·day.suspectLog·me.suspectTo 로 필드별 복사한다. 다시 하기·대기실 되돌리기는 허용 목록 복사라 담지 않고 beginGame 도 뺀다(D-08). */
  notes?: NoteRow[];
  /** 이어지는 의심 표시가 활성화된 첫 일차. 이미 만료된 이전 규칙의 기록을 다시 붙이지 않는다. */
  notesCarryFrom?: number;
  hostId: string;
  nextJoinSeq: number;
  players: Player[];
  /**
   * 쉬는 사람(결정 D-13, 11-08): 다시 하기에서 준비하지 않은 사람. 참가자 목록(players) 밖에 있어 게임 코드(역할·승패·투표·월드·채널)가 보지 않는다.
   * 이들이 받는 것은 buildView 의 쉬는 사람 분기가 만든 state 뿐이다. 판이 ended 로 들어서면 enterEnded 가 sat 로 players 에 합류시킨다.
   */
  bench?: Player[];
  /** 이전 버전에서 저장한 맵 선택. 새 판은 재즈 바에서 열린다. */
  mapChoice?: MapChoice;
  /**
   * 서버 전용 첫날 키워드. 없으면 keyword 단계를 건너뛴다(D-29, 옛 저장 방·시험 스위치 끔).
   * hiddenCitizenSeats 는 제시어를 가린 시민팀 좌석이다. 예전 판에는 없으며 어떤 뷰에도 보내지 않는다.
   */
  keyword?: { genre: string; word: string; hiddenCitizenSeats?: number[] };
  /** 서버 전용. 확정 제출한 답은 서버 접수 순서로 저장한다. closeKeyword에서 지운다. */
  answerSubmits?: Array<{ seat: number; text: string }>;
  /** 서버 전용. 원탁 순서의 전체 답안. 발표 중에는 현재 한 줄만 뷰에 보낸다. */
  keywordAnswers?: Array<{ order: number; seat: number; text: string | null }>;
  /** 서버 전용. 첫날 답안 발표의 현재 위치. 토론에서 지운다. */
  keywordPresentationIndex?: number;
  /** 서버 전용. 제시어가 공개된 위치. 예전 판은 첫날 저녁의 공개 위치를 이어 간다. */
  keywordReveal?: "beforeDiscussion" | "afterDay";
  /** 서버 전용. 이전 버전에서 진행한 판의 D1 떠보기 기록을 보존한다. */
  keywordProbed?: true;
  /**
   * 서버 전용(23-10, D-16). 판이 시작된 시각(ms) — beginGame 이 now 로 기록하고 D1 판 길이 계산에만 쓴다. 어떤 view·프레임에도 싣지 않는다.
   * 다시 하기 허용 목록 밖이라 새 판은 beginGame 이 다시 기록한다.
   */
  startedAt?: number;
  /**
   * 서버 전용(23-10, D-16). D1 games 의 판 id(uuid) — 방 DO 가 handleStart·handleRematch 직후 붙인다(beginGame 은 순수라 uuid 를 만들지 않는다).
   * 방 코드와 무관하고 어떤 view·프레임에도 싣지 않는다. 다시 하기 허용 목록 밖이라 새 판에 넘어가지 않는다.
   */
  gameId?: string;
  /**
   * 서버 전용(23-08, D-11). 조기 진행이 마감을 줄이기 전의 원래 마감 — 찬반 번복 연장의 상한이다. 키(phase+day)가 다르면 무시하므로 지우지 않는다.
   * 다시 하기 허용 목록 밖이라 새 판에 넘어가지 않는다. 어떤 view·프레임에도 싣지 않는다(T-23-31).
   */
  earlyFrom?: { phase: PhaseId; day: number; endsAt: number };
  /** 판의 맵. 새 판은 재즈 바이며 예전 광장 저장은 복원할 때 이전한다. */
  map?: MapId;
  /** 라운드 시작 때 고정한 재즈 바의 논리 좌석 → 물리 의자. 좌석 번호나 공개 위치 프레임은 바꾸지 않는다. */
  barChairs?: Partial<Record<number, number>>;
  /** 서버 전용(결정 0022). 방을 만들 때만 정해지는 테스트 방 표시 — true 일 때만 키가 있다. 테스트 방 방장 도구의 문이다. */
  testMode?: true;
  /** 서버 전용(결정 0022). 테스트 방 방장이 고른 다음 판 직업. 대기실 복귀 뒤에도 남아 새 판마다 다시 쓰인다. 없으면 무작위. */
  testRole?: RoleId;
  /** 서버 전용(결정 0022·0024 확장, P-13). 테스트 방 방장이 고른 봇 투표 규칙 — 무작위가 아닌 값만 저장한다. 대기실 복귀 뒤에도 남는다. 둘 다 무작위면 키가 없다. */
  testBotVote?: { exec?: "yes" | "no"; pick?: "host" | "other" };
  /** 서버 전용(결정 0024). 지금 단계의 봇 행동 계획(단계:마감 키 + 행동 시각 목록). 단계가 바뀌면 낡아 버려진다. 어떤 view 에도 싣지 않는다. */
  botPlan?: BotPlan;
  /** 서버 전용(결정 0063-1). 지목 차례 진행. enterNomination 이 만들고 resolveNomination·enterDiscussion 이 지운다. 공개 모양은 view 의 day.turn(필드별 복사). i: -1 모이는 중 · 0..order.length-1 차례 · order.length 끝 알림. */
  pickTurn?: PickTurn;
  /** 서버 전용(결정 0066-4). 동점 결선 진행. resolveNomination 이 세우고 resolveRunoff·enterDiscussion 이 지운다. 공개 모양은 view 의 day.runoff(필드별 복사). */
  runoff?: RunoffState;
  /** 서버 전용(결정 0066-5). 마지막 3인 결전 진행. dayAnnounce 마감 훅이 세우고 resolveShowdown·enterDiscussion 이 지운다. 공개 모양은 view 의 day.showdown(필드별 복사). */
  showdown?: ShowdownState;
}

/** 판 번호를 읽는 한 곳 — 없으면 1(옛 저장 방 호환, D-26). */
export function roundOf(state: Pick<RoomState, "round">): number {
  return state.round ?? 1;
}

export type CreateRoomStateResult = { ok: true; state: RoomState } | { ok: false; error: "NICKNAME_INVALID" };

export function createRoomState(input: {
  code: string;
  hostId: string;
  hostToken: string;
  hostNickname: string;
  now: number;
  testMode?: boolean;
}, randInt: (n: number) => number = () => 0): CreateRoomStateResult {
  const checked = validateNickname(input.hostNickname);
  if (!checked.ok) return { ok: false, error: "NICKNAME_INVALID" };
  const host: Player = {
    id: input.hostId,
    token: input.hostToken,
    seat: 0,
    nickname: checked.nickname,
    nicknameKey: checked.key,
    joinSeq: 0,
    connected: false,
    connId: null,
    animal: pickFreeAnimal([], randInt),
  };
  return {
    ok: true,
    state: {
      code: input.code,
      createdAt: input.now,
      expiresAt: input.now + UNCONNECTED_ROOM_TTL_MS,
      everConnected: false,
      phase: "lobby",
      phaseEndsAt: null,
      hostId: input.hostId,
      nextJoinSeq: 1,
      players: [host],
      ...(testFeaturesEnabled(input) ? { testMode: true as const } : {}),
    },
  };
}

export function hostOf(state: RoomState): Player {
  const host = state.players.find((p) => p.id === state.hostId);
  if (!host) throw new Error("hostOf: host is not in this room");
  return host;
}

export type JoinError = "GAME_STARTED" | "ROOM_FULL" | "NICKNAME_INVALID" | "NICKNAME_TAKEN";

/** 비어 있는 가장 낮은 자리 번호(0~MAX_PLAYERS-1). 앉은 자리는 나갈 때까지 바뀌지 않는다(D-09). */
export function lowestFreeSeat(players: readonly Player[]): number {
  const taken = new Set(players.map((p) => p.seat));
  let seat = 0;
  while (taken.has(seat)) seat += 1;
  return seat;
}

/** id·token 은 인자로만 받는다 — 난수는 호출하는 쪽(방 Durable Object)의 몫이다. */
export function joinRoom(
  state: RoomState,
  input: { playerId: string; token: string; nickname: string },
  randInt: (n: number) => number = () => 0,
): { ok: true; state: RoomState; player: Player } | { ok: false; error: JoinError } {
  // 검사 순서가 계약이다: 시작됨 → 정원(끊긴 사람 포함, 결정 0012) → 닉네임 형식 → 닉네임 중복.
  if (state.phase !== "lobby") return { ok: false, error: "GAME_STARTED" };
  const occupants = [...state.players, ...(state.bench ?? [])];
  if (occupants.length >= MAX_PLAYERS) return { ok: false, error: "ROOM_FULL" };
  const checked = validateNickname(input.nickname);
  if (!checked.ok) return { ok: false, error: "NICKNAME_INVALID" };
  if (occupants.some((p) => p.nicknameKey === checked.key)) return { ok: false, error: "NICKNAME_TAKEN" };
  const player: Player = {
    id: input.playerId,
    token: input.token,
    seat: lowestFreeSeat(occupants),
    nickname: checked.nickname,
    nicknameKey: checked.key,
    joinSeq: state.nextJoinSeq,
    connected: false,
    connId: null,
    animal: pickFreeAnimal(occupants, randInt),
  };
  return {
    ok: true,
    state: { ...state, nextJoinSeq: state.nextJoinSeq + 1, players: [...state.players, player] },
    player,
  };
}

function earliestJoined(players: readonly Player[]): Player {
  return players.reduce((best, p) => (p.joinSeq < best.joinSeq ? p : best));
}

export type LeaveError = "WRONG_PHASE" | "NOT_IN_ROOM"; // NOT_IN_ROOM 은 내부 전용 — 방 Durable Object 가 BAD_MESSAGE 로 바꾼다

/**
 * 대기실과 결과 단계(ended)에서만 나갈 수 있다. 마지막 사람이 나가면 대기실에서 state 는 null 이다.
 * 대기실: 방장이 나가면 연결된 사람 가운데 joinSeq 가 가장 작은 사람이 이어받는다 — 연결된 사람이 없으면 전체에서 가장 작은 사람.
 * 이어받는 후보는 봇이 아닌 사람뿐이고(결정 0024), 사람이 아무도 남지 않으면(봇만 남으면) 방을 지운다(state null).
 * 결과 단계(D-14): 그 사람을 지우지 않고 left·connected false·connId null 로 표시한다(방금 끝난 판의 명단이 흔들리지 않게 — 다시 하기가 걷어 간다).
 * 방장이면 연결된 후보(나가는 사람·봇·left 제외) 중 joinSeq 가 가장 작은 사람에게 즉시 넘긴다 — 후보가 없으면 그대로.
 * 방장이 끊긴 것만으로 바뀌는 길은 continuity.ts 의 resolveHost(유예 45초, D-17)다. 그 밖의 단계는 WRONG_PHASE.
 */
export function leaveRoom(
  state: RoomState,
  playerId: string,
): { ok: true; state: RoomState | null } | { ok: false; error: LeaveError } {
  if (state.phase === "ended") {
    if (!state.players.some((p) => p.id === playerId)) return { ok: false, error: "NOT_IN_ROOM" };
    const players = state.players.map((p) =>
      p.id === playerId ? { ...p, left: true as const, connected: false, connId: null } : p,
    );
    const successor = playerId === state.hostId ? hostSuccessor(players, playerId) : undefined;
    return { ok: true, state: { ...state, players, hostId: successor?.id ?? state.hostId } };
  }
  if (state.phase !== "lobby") return { ok: false, error: "WRONG_PHASE" };
  if (!state.players.some((p) => p.id === playerId)) return { ok: false, error: "NOT_IN_ROOM" };
  const remaining = state.players.filter((p) => p.id !== playerId);
  const humans = remaining.filter((p) => p.isBot !== true);
  if (remaining.length === 0 || humans.length === 0) return { ok: true, state: null };
  if (playerId !== state.hostId) return { ok: true, state: { ...state, players: remaining } };
  const connected = humans.filter((p) => p.connected);
  const successor = earliestJoined(connected.length > 0 ? connected : humans);
  return { ok: true, state: { ...state, hostId: successor.id, players: remaining } };
}

export type KickError = "NOT_HOST" | "CANNOT_KICK";

/** 방장만, 대기실에서, 연결이 끊긴 다른 사람에게만 통한다. 연결 중인 사람·방장 자신·빈 자리·시작 뒤는 CANNOT_KICK. */
export function kickPlayer(
  state: RoomState,
  actorId: string,
  targetSeat: number,
): { ok: true; state: RoomState; removedId: string } | { ok: false; error: KickError } {
  if (actorId !== state.hostId) return { ok: false, error: "NOT_HOST" };
  if (state.phase !== "lobby") return { ok: false, error: "CANNOT_KICK" };
  const target = state.players.find((p) => p.seat === targetSeat);
  if (!target || target.id === state.hostId || target.connected) return { ok: false, error: "CANNOT_KICK" };
  return {
    ok: true,
    state: { ...state, players: state.players.filter((p) => p.id !== target.id) },
    removedId: target.id,
  };
}

/** 연결 중인 사람 수. 서버(시작 판정)와 화면(인원·버튼)이 같은 함수를 쓴다 — 입력은 connected 만 있으면 된다. */
export const connectedCount = (players: readonly { connected: boolean }[]): number =>
  players.filter((p) => p.connected).length;

export type StartError = "NOT_HOST" | "WRONG_PHASE" | "NOT_ENOUGH_PLAYERS";

/**
 * 첫날 키워드를 고르는 서버 쪽 함수(WR-03). 방 Durable Object 가 keywords.ts 의 pickKeyword 를 넘긴다 — 이 파일은 키워드 목록을 import 하지 않는다
 * (클라이언트가 connectedCount 때문에 이 파일을 import 하므로 목록이 브라우저 번들 그래프에 들어오면 안 된다, keywordStaticGuard 전이 가드).
 * 장르 randInt 한 번 → 단어 randInt 한 번 순서로 난수를 쓴다. 넘기지 않으면 키워드 단계가 없다(D-29).
 */
export type KeywordPicker = (randInt: (n: number) => number) => { genre: string; word: string };

/**
 * 시작할 수 있으면 null. 검사 순서는 NOT_HOST → WRONG_PHASE → NOT_ENOUGH_PLAYERS.
 * 인원은 연결된 사람 기준이다(결정 0012): 끊긴 사람은 자리를 지키지만 세지 않는다.
 * 입력은 서버 상태와 요청자 id 뿐이다 — 클라이언트가 보낸 방장 여부·인원·연결 상태는 쓰지 않는다.
 */
export function checkStart(state: RoomState, actorId: string): StartError | null {
  if (actorId !== state.hostId) return "NOT_HOST";
  if (state.phase !== "lobby") return "WRONG_PHASE";
  if (connectedCount(state.players) < MIN_PLAYERS) return "NOT_ENOUGH_PLAYERS";
  return null;
}

/**
 * 게임을 시작한다: checkStart 를 통과해야 하고(연결된 사람 4명 이상), 역할은 끊긴 사람을 포함해 앉아 있는 모두에게 준다
 * (결정 0012, D-16 "돌아오면 자기 역할로 이어서"). 자리 수 ≥ 연결자 수 ≥ 4 이므로 assignRoles 의 4~8명 범위 안이다.
 * 난수는 인자 randInt 로만 받는다(방 Durable Object 는 cryptoRandInt 를 넘긴다) — 이 파일에서 전역 난수나 시각 시드를 쓰지 않는다.
 * 배정 입력은 seat 오름차순 id 라 같은 시드·같은 상태는 같은 배정을 낸다. now 는 서버 시각이다.
 * pickKeyword 는 서버(방 DO)가 넘기는 첫날 키워드 선택 함수다(WR-03) — 없으면 키워드를 고르지 않는다(옛 흐름).
 */
export function startGame(
  state: RoomState,
  actorId: string,
  now: number,
  randInt: (n: number) => number,
  pickKeyword?: KeywordPicker,
): { ok: true; state: RoomState } | { ok: false; error: StartError } {
  const error = checkStart(state, actorId);
  if (error !== null) return { ok: false, error };
  return { ok: true, state: { ...beginGame(state, now, randInt, pickKeyword), expiresAt: now + ROOM_TTL_MS } };
}

/**
 * 새 판의 본체(startGame 과 다시 하기 rematch 가 함께 쓴다, 11-08): 전원에게 역할과 재즈 바 좌석을 배정한다.
 * 만료(expiresAt)는 건드리지 않는다 — 시작은 now + ROOM_TTL_MS, 다시 하기는 min(방 생성 + 12시간, now + ROOM_TTL_MS)로 호출하는 쪽이 정한다.
 * 옷장에서 고른 의상은 새 판에도 보관한다.
 * players 는 4~8명이어야 한다(호출하는 쪽이 보장). 입력은 바꾸지 않는다.
 * 키워드는 호출하는 쪽이 넘긴 pickKeyword 로 고른다(WR-03) — 이 파일은 키워드 목록을 알지 못한다. 시험 스위치(KEYWORD_SWITCH)도 호출하는 쪽이 읽는다.
 */
export function beginGame(
  state: RoomState,
  now: number,
  randInt: (n: number) => number,
  pickKeyword?: KeywordPicker,
): RoomState {
  const seated = [...state.players].sort((a, b) => a.seat - b.seat);
  const orderedIds = seated.map((p) => p.id);
  const shuffled = assignRoles(orderedIds, randInt);
  // 테스트 방(결정 0022): 방장이 고른 직업이 지금 인원 구성에 있을 때만 방장과 그 직업 보유자를 맞바꾼다. 없으면 무작위 그대로.
  const roles =
    testFeaturesEnabled(state) && state.testRole !== undefined && rolesInPlay(seated.length).includes(state.testRole)
      ? giveRoleTo(shuffled, orderedIds, state.hostId, state.testRole)
      : shuffled;
  // 고르는 함수가 없으면(스위치 끔) 이전 판의 keyword 도 지운다.
  // 의심 포스트잇(notes)도 같은 구조 분해로 뺀다 — 새 판에 어제 판의 종이가 따라오지 않게(벨트, D-08).
  const {
    keyword: _prevKeyword, answerSubmits: _prevSubmits, keywordAnswers: _prevAnswers,
    keywordPresentationIndex: _prevPresentation, keywordReveal: _prevReveal, notes: _prevNotes, notesCarryFrom: _prevNotesCarryFrom,
    barChairs: _prevChairs, phaseSkipVotes: _prevSkip, ...rest
  } = state;
  const keyword = pickKeyword !== undefined ? pickKeyword(randInt) : undefined;
  const hiddenCitizenSeats: number[] = [];
  if (keyword !== undefined) {
    const candidates = seated.filter((p) => roles.get(p.id) !== "mafia").map((p) => p.seat);
    const citizenCount = [...roles.values()].filter((role) => role === "citizen").length;
    const hideCount = Math.min(Math.round(citizenCount * 0.4), candidates.length - 2);
    for (let i = 0; i < hideCount; i += 1) {
      hiddenCitizenSeats.push(candidates.splice(randInt(candidates.length), 1)[0]!);
    }
  }
  return {
    ...rest,
    ...(keyword !== undefined ? { keyword: { ...keyword, hiddenCitizenSeats } } : {}),
    barChairs: barChairAssignment(seated.map((p) => p.seat)),
    startedAt: now,
    map: ROOM_MAP_ID,
    phase: "assigning",
    phaseEndsAt: now + ASSIGNING_MS,
    players: state.players.map((p) => ({ ...p, role: roles.get(p.id) })),
  };
}

/**
 * 지금의 PhaseId 에 없는 옛 단계 이름 — 이 함수 한 곳에서만 문자열로 비교한다.
 * "day": 1페이즈가 저장한 종착 낮 단계. "claimReveal": 결정 0027: 이 이름은 더는 단계가 아니다(공개 연출 2초 단계 삭제, 결정 0023).
 * "claim": 순차 주장 단계 — 7페이즈(CHAT-06)에서 없어졌다.
 * "execVote"·"candidateVote"·"candidateVoteReveal": 4페이즈 처형 여부 투표·후보 선택·후보 공개 — 8페이즈(결정 0060-12)에서 없어졌다.
 */
const LEGACY_PHASES = {
  day: "day",
  claimReveal: "claimReveal",
  claim: "claim",
  execVote: "execVote",
  candidateVote: "candidateVote",
  candidateVoteReveal: "candidateVoteReveal",
} as const;
/** 8페이즈에서 없어진 옛 투표 단계 셋(결정 0060-12). 이 단계로 저장된 방은 discussion 으로 옮기고 그날의 투표 흔적을 지운다. */
const LEGACY_VOTE_PHASES: readonly string[] = [LEGACY_PHASES.execVote, LEGACY_PHASES.candidateVote, LEGACY_PHASES.candidateVoteReveal];
/** 옛 4페이즈 개인 투표 키 둘(처형 여부·후보 선택) — Player 선언은 08-21 에 사라졌다. 어느 단계로 저장됐든 키째 뺀다. */
const LEGACY_VOTE_PLAYER_KEYS = ["execVote", "candidateVote"] as const;
/** 옛 투표 단계에서 옮길 때 같이 지우는 그날의 새 흐름 개인 키(지목·찬반·토론 끝내기 누름). 새 단계로 저장된 방에는 쓰지 않는다. */
const DAY_PERSONAL_KEYS = ["nominate", "verdictVote", "endVote"] as const;
/** 순차 주장 단계가 방 상태에 쥐던 키 다섯 — 정규화가 키째 뺀다. 필드 선언은 RoomState 에서 사라졌다. */
const LEGACY_CLAIM_STATE_KEYS = ["claimOrder", "claimIdx", "claimStart", "claimPick", "claimLog"] as const;
/** 결정 0023 이전 Player 의 주장 필드 — 지금은 방 상태의 claimLog 로 대신한다. */
const LEGACY_CLAIM_KEYS = ["claimChoice", "claimShown", "claimLast", "claimChanged"] as const;
/** 결정 0058 로 대체된 채팅 옛 번호 필드(방 키). 줄 번호는 이제 채널별로 DO 가 chat: 키 복원 때 다시 센다. */
const LEGACY_CHAT_ROOM_KEYS = ["nextMessageSeq", "nextNightSeq"] as const;

function normalizeExperimentalRoom(stored: RoomState, now: number): RoomState {
  const legacy = stored as RoomState & { playtest?: boolean; firstBallotOutcome?: { result?: { target?: unknown } } };
  const hasBallots = stored.players.some((player) => Object.hasOwn(player, "firstBallot"));
  const oldBotPlan = stored.botPlan?.steps.some(({ act }) => (act.t as string) === "firstBallot") === true;
  if (!Object.hasOwn(legacy, "playtest") && !Object.hasOwn(legacy, "firstBallotOutcome") && !hasBallots && !oldBotPlan) return stored;

  const { playtest, firstBallotOutcome, ...room } = legacy;
  if (oldBotPlan) delete room.botPlan;
  if (hasBallots) {
    room.players = room.players.map((player) => {
      const { firstBallot: _ballot, ...kept } = player as Player & { firstBallot?: unknown };
      return kept;
    });
  }
  if ((room.day ?? 1) !== 1 || playtest !== true) return room;

  if (room.phase === "verdict") {
    const target = firstBallotOutcome?.result?.target;
    const candidate = room.players.find((player) => player.seat === target && isAlive(player));
    // 공개된 실험 표결은 다음 정상 단계에서 이어 간다. 공개 전 표는 일반 찬반 표로 해석할 수 없다.
    const phase: PhaseId = candidate ? "defense" : target === null ? afterDayOf(room) : "verdict";
    delete room.botPlan;
    delete room.earlyFrom;
    delete room.phaseSkipVotes;
    delete room.phaseStartsAt;
    if (candidate) room.verdict = { passed: true, candidate: candidate.seat };
    else delete room.verdict;
    if (phase === "verdict") {
      room.players = room.players.map(({ verdictVote: _vote, ...player }) => player);
    }
    const resumed = phase === "night" ? enterNight({ ...room, phase }) : { ...room, phase };
    const startsAt = PHASE_INTRO_SWITCH.on && phaseHasIntro(phase, false) ? now + PHASE_INTRO_MS : now;
    if (startsAt !== now) resumed.phaseStartsAt = startsAt;
    resumed.phaseEndsAt = startsAt + phaseDurationOf(resumed)!;
    return resumed;
  }

  if (room.phaseEndsAt !== null && room.phaseEndsAt > now &&
    (room.phase === "roleReveal" || room.phase === "discussion" || room.phase === "morning")) {
    const normalEnd = Math.max(now, (room.phaseStartsAt ?? now) + phaseDurationOf(room)!);
    if (room.phaseEndsAt > normalEnd) {
      room.phaseEndsAt = normalEnd;
      delete room.earlyFrom;
      delete room.botPlan;
    }
  }
  return room;
}

/**
 * 저장소에서 읽은 방 상태를 새 코드에 맞춘다. 순수 함수다 — 호출(DO 생성자)과 알람 재설정은 호출하는 쪽의 몫이다.
 * - 옛 표시(isLegacyV3Room: 22페이즈 시점 tutorial 단계·tutorialPassed·tutorialDone)가 있는 방은 다른 규칙보다 먼저 대기실로 되돌린다(toLobbyFromLegacy, 결정 0089·D-03·D-29).
 *   표시가 없는 판 중 방은 그대로 둔다 — DO 가 다시 깰 때마다 진행 중 판을 잃지 않게(하이버네이션 재기동 안전). 호출하는 쪽은 phase 가 바뀌면 알람을 다시 건다.
 * - 1페이즈에서 저장된 방은 phase 가 "day"(마감 없음)일 수 있는데, 이 값은 PhaseId 에 없어 buildView 가 PHASE_DEFS 를 조회하다 터진다.
 *   그런 방은 낮 시작 발표(dayAnnounce)로 옮기고 마감을 now + DAY_ANNOUNCE_MS, 일차를 1로 둔다.
 * - 옛 공개 연출 단계(claimReveal)로 저장된 방은 discussion 으로 옮기고 마감을 now + DISCUSSION_MS 로 둔다(주장 기록은 새 방에 없다).
 * - 순차 주장 단계(claim)로 저장된 방은 discussion 으로 옮기고 마감을 now + DISCUSSION_MS 로 둔다(그날 주장 기록은 사라진다, A1).
 * - 옛 투표 단계(execVote·candidateVote·candidateVoteReveal)로 저장된 방은 discussion 으로 옮기고 마감을 now + DISCUSSION_MS 로 둔다. 일차와 지난 날 투표 기록(voteLog)은 그대로이고,
 *   그날의 verdict·execution·오늘 일차 voteLog 줄(있으면)과 개인 키(execVote·candidateVote·nominate·verdictVote·endVote)를 키째 뺀다(결정 0060-12, RESEARCH A9 — 진행 중이던 판이 토론으로 되돌아가는 것은 배포 순간 한 번뿐인 수용 가능한 이전이다).
 *   호출하는 쪽(DO 생성자)은 마감이 바뀌면 알람을 다시 건다.
 * - 차례 정보(pickTurn) 없이 저장된 지목(nomination) 방은 enterNomination 으로 지목을 다시 시작하고 마감을 now + NOMINATION_GATHER_MS(모이기)로 둔다(결정 0063-1, 그날 지목 표는 지워진다). 호출하는 쪽은 마감이 바뀌면 알람을 다시 건다.
 * - 옛 투표 개인 키(execVote·candidateVote)와 방 키 lastExecPhrase(처형 문구 번호, 08-22 에 없어짐)는 어느 단계에 있든 키째 뺀다.
 * - 방 상태의 주장 키 다섯(claimOrder·claimIdx·claimStart·claimPick·claimLog)은 어느 단계에 있든 키째 뺀다.
 * - 모든 플레이어에서 옛 주장 필드 넷을 키째 뺀다.
 * 채팅은 서버에 저장하지 않는다(결정 0017-7) — 배포 전 저장된 messages 는 깨어날 때 지운다.
 * 채팅 옛 번호·쿨다운 필드(결정 0058 로 대체): 방 키 nextMessageSeq·nextNightSeq 와 Player 키 lastSendAt 도 키째 뺀다.
 * - 판 종류(22-07, D-01·D-03·D-29): mode 키가 저장된 방은 옛 표시다 — 판 중이면 대기실로 되돌리고 대기실이면 mode 키만 지운다(값이 허용 밖이어도 같다). 옛 개인 키 stats 도 같다.
 * - 실험 방은 참가자·역할·기록을 보존하고 일반 규칙으로 이어 간다. 미공개 실험 표결만 일반 찬반에서 다시 연다.
 * 아무것도 해당하지 않으면 같은 객체를 돌려준다(DO 생성자의 "바뀌었을 때만 저장·알람" 규칙이 이 동일성에 기댄다).
 * 새 optional 필드가 없는 옛 상태는 읽는 쪽 기본값이 받는다(RESEARCH Pattern 6).
 */
export function normalizeStoredRoom(stored: RoomState, now: number): RoomState {
  // 옛 표시가 있는 방은 다른 정규화·맵·모드 조회보다 먼저 대기실로 되돌린다(결정 0089, D-03·D-29) — PHASE_DEFS 에 없는 단계로 tick 이 죽지 않게.
  // 표시가 없는 방은 이 분기를 지나쳐 아래 기존 규칙만 탄다(하이버네이션 재기동에 진행 중 판을 잃지 않는다, T-22-04).
  if (isLegacyV3Room(stored)) return toLobbyFromLegacy(stored);
  stored = normalizeExperimentalRoom(stored, now);
  const phase = stored.phase as string;
  const isLegacyDay = phase === LEGACY_PHASES.day;
  const isLegacyReveal = phase === LEGACY_PHASES.claimReveal;
  const isLegacyClaim = phase === LEGACY_PHASES.claim;
  const isLegacyVote = LEGACY_VOTE_PHASES.includes(phase);
  // 순차 지목이 켜진 판(저장된 방의 판 규칙)일 때만 — 동시 투표 방은 그대로 둔다(DO 재기동마다 투표를 다시 시작하던 결함 방지).
  // 09.1-04(결정 0063-1): 차례 정보 없이 저장된 지목 방(배포 순간 진행 중이던 판)은 지목을 지금 시각부터 다시 시작한다 — 그날 지목 표는 지워진다(공개 정보, 한 번뿐).
  const isLegacyNomination = RULES.pickTurn && stored.phase === "nomination" && stored.pickTurn === undefined;
  const hasOldVoteRoomKey = Object.hasOwn(stored, "lastExecPhrase");
  const hasOldVotePlayerKeys = stored.players.some((p) => LEGACY_VOTE_PLAYER_KEYS.some((key) => Object.hasOwn(p, key)));
  const hasOldClaimState = LEGACY_CLAIM_STATE_KEYS.some((key) => Object.hasOwn(stored, key));
  const hasOldMessages = Object.hasOwn(stored, "messages");
  const hasOldChatRoomKeys = LEGACY_CHAT_ROOM_KEYS.some((key) => Object.hasOwn(stored, key));
  const hasOldPlayerFields = stored.players.some((p) => LEGACY_CLAIM_KEYS.some((key) => Object.hasOwn(p, key)) || Object.hasOwn(p, "lastSendAt"));
  if (!isLegacyDay && !isLegacyReveal && !isLegacyClaim && !isLegacyVote && !isLegacyNomination && !hasOldVoteRoomKey && !hasOldVotePlayerKeys && !hasOldClaimState && !hasOldMessages && !hasOldChatRoomKeys && !hasOldPlayerFields) return stored;
  // 옛 키는 구조 분해로만 뺀다. 필드 선언이 RoomState 에서 사라져도 컴파일되게 지역 교차 타입으로 받는다.
  const {
    messages: _dropped,
    claimOrder: _order,
    claimIdx: _idx,
    claimStart: _start,
    claimPick: _pick,
    claimLog: _log,
    nextMessageSeq: _msgSeq,
    nextNightSeq: _nightSeq,
    lastExecPhrase: _execPhrase,
    ...rest
  } = stored as RoomState & {
    lastExecPhrase?: unknown;
    messages?: unknown;
    claimOrder?: unknown;
    claimIdx?: unknown;
    claimStart?: unknown;
    claimPick?: unknown;
    claimLog?: unknown;
    nextMessageSeq?: unknown;
    nextNightSeq?: unknown;
  };
  let next: RoomState = rest;
  if (hasOldPlayerFields) {
    next = {
      ...next,
      players: next.players.map((p) => {
        const { claimChoice: _a, claimShown: _b, claimLast: _c, claimChanged: _d, lastSendAt: _e, ...kept } = p as typeof p & Record<string, unknown>;
        return kept as typeof p;
      }),
    };
  }
  if (hasOldVotePlayerKeys || isLegacyVote) {
    const dropKeys: readonly string[] = isLegacyVote ? [...LEGACY_VOTE_PLAYER_KEYS, ...DAY_PERSONAL_KEYS] : LEGACY_VOTE_PLAYER_KEYS;
    next = {
      ...next,
      players: next.players.map((p) => {
        if (!dropKeys.some((key) => Object.hasOwn(p, key))) return p;
        const kept: Record<string, unknown> = { ...p };
        for (const key of dropKeys) delete kept[key];
        return kept as unknown as typeof p;
      }),
    };
  }
  if (isLegacyVote) {
    // 그날의 찬반 결과·처형 발표는 새 토론에 새면 안 된다(RESEARCH Pitfall 1). voteLog 는 지난 날 기록이라 그대로 둔다.
    // 오늘 줄(candidateVote·candidateVoteReveal 로 저장된 방에는 여부 투표 마감이 이미 쌓았다)은 새 지목 마감이 같은 날 줄을 다시 쌓으므로 지운다 — 같은 일차 줄이 둘이 되지 않게.
    const { verdict: _verdict, execution: _execution, voteLog, ...cleared } = next;
    const today = next.day ?? 1;
    const kept = voteLog?.filter((entry) => entry.n !== today);
    return {
      ...cleared,
      ...(voteLog === undefined ? {} : { voteLog: kept!.length === voteLog.length ? voteLog : kept! }),
      phase: "discussion",
      phaseEndsAt: now + DISCUSSION_MS,
    };
  }
  if (isLegacyDay) return { ...next, phase: "dayAnnounce", phaseEndsAt: now + DAY_ANNOUNCE_MS, day: 1 };
  if (isLegacyReveal || isLegacyClaim) return { ...next, phase: "discussion", phaseEndsAt: now + DISCUSSION_MS };
  if (isLegacyNomination) return { ...enterNomination(next), phaseEndsAt: now + NOMINATION_GATHER_MS };
  return next;
}

/**
 * 옛 방 표시 — 이 표 한 곳이 "배포 전에 저장된 방"을 알아보는 기준이다(결정 0089, D-03·D-29). 이후 삭제 계획이 키를 하나씩 더한다.
 * 22-03: 옛 튜토리얼 — 방 키 tutorialPassed, 개인 키 tutorialDone, 단계 "tutorial".
 * 22-04: 원인 흐름 — 방 키 lamps(등불 켜짐)·scene(아침 현장), 개인 키 skipVote(건너뛰기)·errandCut(자른 등불)·sceneSeen(살핀 지점). 22-05: 마을 — 저장된 맵 값 town(옛 값)(방 map 또는 방장 선택 mapChoice, 타입에서 빠졌으므로 문자열로 비교한다). 구역·문 기억은 방이 아니라 world 저장소의 키라 표시에 없다(복원이 모르는 키를 무시한다). 22-06: 심부름 — 단계 errand, 방 키 errandTickAt(표본 시각)·errandLast(마지막 목격 줄), 개인 키 errandPlaces·errandDone·errandNear·errandSeen·errandFake(저장에 남은 심부름 상태). 22-07: 판 종류 — 방 키 mode(basic·extended, 허용 밖 값 포함), 개인 키 stats(22-01 이 지운 판 통계의 저장 흔적).
 */
const LEGACY_V3_ROOM_KEYS: readonly string[] = ["tutorialPassed", "lamps", "scene", "errandTickAt", "errandLast", "mode"];
const LEGACY_V3_PLAYER_KEYS: readonly string[] = ["tutorialDone", "skipVote", "errandCut", "sceneSeen", "errandPlaces", "errandDone", "errandNear", "errandSeen", "errandFake", "stats"];
const LEGACY_V3_PHASES: readonly string[] = ["tutorial", "errand"];

/** 22-05: 마을 맵으로 저장된 방인가(MapId 에서 빠진 값이라 문자열로 비교한다). */
function hasLegacyTown(stored: RoomState): boolean {
  return (stored.map as string | undefined) === "town" || (stored.mapChoice as string | undefined) === "town";
}

/**
 * 옛 표시가 하나라도 있는 방인가. 표시가 없는 방(지금 판 중인 새 방 포함)은 거짓이다 —
 * 방 DO 는 하이버네이션이라 생성자(normalizeStoredRoom)가 판 중에도 자주 다시 돌므로, "게임 중인 방 전부"를 되돌리면 새 판이 깰 때마다 사라진다(T-22-04).
 */
export function isLegacyV3Room(stored: RoomState): boolean {
  return (
    LEGACY_V3_PHASES.includes(stored.phase as string) ||
    hasLegacyTown(stored) ||
    LEGACY_V3_ROOM_KEYS.some((key) => Object.hasOwn(stored, key)) ||
    stored.players.some((p) => LEGACY_V3_PLAYER_KEYS.some((key) => Object.hasOwn(p, key)))
  );
}

/** src 에서 keys 에 든 키만(값이 undefined 가 아닐 때) 하나씩 복사한 새 객체 — rematch 의 copyKeys 와 같은 모양. */
function pickKeys<T extends object, K extends keyof T>(src: T, keys: readonly K[]): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of keys) {
    if (Object.hasOwn(src, key) && src[key] !== undefined) out[key] = src[key];
  }
  return out;
}

/**
 * 옛 방을 대기실로 되돌린다(D-03·D-29): 방·사람 식별과 방장이 고른 값(REMATCH 허용 목록)만 남고 판 진행 키(day·voteLog·verdict·winner·역할 등)는 남기지 않는다.
 * 이미 대기실인 방은 옛 키만 지운다. 입력은 바꾸지 않는다.
 */
export function toLobbyFromLegacy(stored: RoomState): RoomState {
  if (stored.phase === "lobby") {
    const rest: Record<string, unknown> = { ...stored };
    for (const key of LEGACY_V3_ROOM_KEYS) delete rest[key];
    if ((stored.map as string | undefined) === "town") delete rest.map;
    if ((stored.mapChoice as string | undefined) === "town") delete rest.mapChoice;
    return {
      ...(rest as unknown as RoomState),
      players: stored.players.map((p) => {
        if (!LEGACY_V3_PLAYER_KEYS.some((key) => Object.hasOwn(p, key))) return p;
        const kept: Record<string, unknown> = { ...p };
        for (const key of LEGACY_V3_PLAYER_KEYS) delete kept[key];
        return kept as unknown as Player;
      }),
    };
  }
  const lobby: RoomState = {
    ...pickKeys(stored, REMATCH_ROOM_KEYS),
    expiresAt: stored.expiresAt,
    phase: "lobby",
    phaseEndsAt: null,
    // 쉬는 사람(bench)도 참가자로 합류시켜 아무도 잃지 않는다(resetToLobby 와 같다).
    players: [...stored.players, ...benchAsPlayers(stored)].map((p) => pickKeys(p, REMATCH_PLAYER_KEYS)),
  };
  // 옛 마을 선택 값은 제거한다(D-03).
  if ((lobby.mapChoice as string | undefined) === "town") {
    const { mapChoice: _dropped, ...rest } = lobby;
    return rest;
  }
  return lobby;
}

export function findPlayerByToken(state: RoomState, token: string): Player | undefined {
  // 봇은 토큰이 없어(빈 문자열) 어떤 hello 로도 붙을 수 없다(결정 0024).
  return state.players.find((p) => p.isBot !== true && p.token === token);
}

export function attachConnection(state: RoomState, playerId: string, connId: string): RoomState {
  // 첫 접속: 짧던 만료를 정상 수명(생성 시각 기준)으로 늘린다. 이미 더 늦은 만료는 줄이지 않는다.
  const first = state.everConnected === false;
  return {
    ...state,
    ...(first ? { everConnected: true, expiresAt: Math.max(state.expiresAt, state.createdAt + ROOM_TTL_MS) } : {}),
    players: state.players.map((p) => {
      if (p.id !== playerId) return p;
      const { disconnectedAt: _gone, away: _away, ...rest } = p; // 돌아오면 끊긴 시각(D-17)과 자리 비움(0130)을 지운다
      return { ...rest, connected: true, connId };
    }),
  };
}

/**
 * 닫힌 소켓의 connId 가 그 플레이어의 최신 connId 일 때만 연결을 끊는다 — 낡은 소켓의 닫힘이 새 연결을 덮지 않게 한다.
 * now 를 주면 끊긴 시각(disconnectedAt, 서버 전용)을 기록한다 — 방장 이양·로비 정리의 입력(D-17·D-18). 안 주면 기록하지 않는다(기존 호출 호환).
 * 결과 단계(ended)에서는 ready 키를 지운다(D-12).
 */
export function detachConnection(state: RoomState, playerId: string, connId: string, now?: number): RoomState {
  return {
    ...state,
    players: state.players.map((p) => {
      if (p.id !== playerId || p.connId !== connId) return p;
      const next: Player = { ...p, connected: false, connId: null, ...(now === undefined ? {} : { disconnectedAt: now }) };
      // 결과 단계에서 끊기면 다시 하기 준비가 풀린다(결정 D-12) — 돌아와서 다시 눌러야 한다.
      if (state.phase === "ended") delete next.ready;
      return next;
    }),
  };
}
