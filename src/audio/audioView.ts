// 12-08: 소리 감독의 입력 — 방 화면이 이미 쓰는 공개 view 에서 허용 필드만 고른다 (D-3, LS-6, T-12-27).
// 이 파일만 RoomView 를 읽는다. 읽는 경로는 test/unit/soundStaticGuard.test.ts 의 허용 목록이 고정한다:
//   view.phase · view.phaseEndsAt · view.day.{n, picked, points, verdictCount, candidate, morning, execution, runoff, showdown, suspects} · view.players · view.me.seat
// 이후 계획(09·10·11)이 필요한 공개 필드를 여기와 허용 목록에 함께 더한다. 역할·선택·기록·관전·본문 필드는 읽지 않는다.
import type { VerdictCount } from "../../shared/game/beats";
import type { PhaseId, RoomView } from "../../shared/protocol";
import { pointsTally } from "../game/dayView";

/** 아침 공개 결과(12-09): 탈락자가 있는가·의사가 살린 아침인가 — 누구인지는 읽지 않는다. 서버가 모두에게 같게 싣는 공개 정보다 */
export interface AudioMorning {
  eliminated: boolean;
  saved: boolean;
}

/** 결선(12-10): 단계(0 앞머리 · 1 투표 · 2 결과)만 읽는다 — 후보·득표·투표자는 읽지 않는다 */
export interface AudioRunoff {
  step: number;
}

/** 마지막 3인 결전(12-10): 말하는 순서(공개 좌석)와 진행 번호 i(-1 모이기 · 0..2 한마디 · 3 동시 지목 · 4 공개). 한마디·지목은 읽지 않는다 */
export interface AudioShowdown {
  order: number[];
  i: number;
}

export interface AudioView {
  phase: PhaseId;
  /** 공개 단계 마감 시각(서버 ms). 없으면 null */
  endsAt: number | null;
  dayN: number | null;
  /** 지목: 고르는 중인가(day.picked 가 있는가). 누가 몇 명 골랐는지는 읽지 않는다 */
  picking: boolean;
  /** 지목 공개 구간: 단독으로 지목당한 사람이 있는가. 공개 전이면 null */
  pointed: boolean | null;
  /** 생사 투표 공개 구간의 합계. 공개 전이면 null */
  verdictCount: VerdictCount | null;
  candidate: number | null;
  morning: AudioMorning | null;
  /** 처형자(day.execution)가 있는가(22-12 P22-14) — 불리언 하나. 처형자 좌석·유언 글은 읽지 않는다. 부결·동점·0표는 처형 단계가 없어 거짓이다 */
  hasExecution: boolean;
  /** 정체 공개의 결과(결정 0130-5): 모두에게 같게 온 공개 값이고, 소리는 화면과 같이 EXEC_REVEAL_AT 에만 난다. 처형 단계가 아니면 null */
  fate: "red" | "cold" | null;
  runoff: AudioRunoff | null;
  showdown: AudioShowdown | null;
  /** 현재 공개 의심표의 붙인 좌석·대상 좌석 쌍. 새로 붙은 표인지 비교할 때만 쓴다. */
  suspectMarks: string[];
  players: { seat: number; alive: boolean }[];
  mySeat: number;
}

/** AudioView 의 키 목록. 시험이 audioViewOf 출력의 키가 이 안에 있음을 단언한다 */
export const AUDIO_VIEW_FIELDS = ["phase", "endsAt", "dayN", "picking", "pointed", "verdictCount", "candidate", "morning", "hasExecution", "fate", "runoff", "showdown", "suspectMarks", "players", "mySeat"] as const;

export function audioViewOf(view: RoomView): AudioView {
  const points = view.day?.points;
  const count = view.day?.verdictCount;
  const execution = view.day?.execution;
  const m = view.day?.morning;
  const ro = view.day?.runoff;
  const sd = view.day?.showdown;
  return {
    phase: view.phase,
    endsAt: view.phaseEndsAt,
    dayN: view.day?.n ?? null,
    picking: view.phase === "nomination" && view.day?.picked !== undefined,
    pointed: view.phase !== "nomination" || points === undefined ? null : pointsTally(view).leader !== undefined,
    verdictCount: count === undefined ? null : { yes: count.yes, no: count.no, passed: count.passed },
    candidate: view.day?.candidate ?? null,
    morning: m === undefined ? null : { eliminated: m.eliminated !== undefined, saved: m.saved === true },
    hasExecution: execution !== undefined,
    fate: execution === undefined ? null : execution.mafia ? "red" : "cold",
    runoff: ro === undefined ? null : { step: ro.step },
    showdown: sd === undefined ? null : { order: [...sd.order], i: sd.i },
    suspectMarks: view.day?.suspects?.map(({ from, to }) => `${from}:${to}`) ?? [],
    players: view.players.map((p) => ({ seat: p.seat, alive: p.alive !== false })),
    mySeat: view.me.seat,
  };
}
