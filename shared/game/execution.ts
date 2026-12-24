// 처형 진입 훅과 처형 없음 이유. 순수 모듈이다 — 현재 시각·전역 난수를 읽지 않고, 입력 상태는 바꾸지 않는다.
// 이 파일이 역할을 읽는 곳은 enterExecution 한 줄이고, 밖으로 나가는 값은 마피아였는지 여부 하나다(결정 0130-5).
import type { NoExecutionReason } from "../protocol";
import { isAlive } from "./alive";
import type { RoomState } from "./room";

/**
 * execution 진입 훅: 변론자를 탈락시키고 처형 발표(좌석·마피아였는지)를 기록한다.
 * 생사 투표가 통과하지 않았거나 변론자가 방에 산 채로 없으면 입력 그대로다.
 */
export function enterExecution(state: RoomState): RoomState {
  if (state.verdict?.passed !== true) return state;
  const seat = state.verdict.candidate;
  const accused = state.players.find((p) => p.seat === seat && isAlive(p));
  if (accused === undefined) return state;
  const mafia = accused.role === "mafia";
  return {
    ...state,
    players: state.players.map((p) => (p === accused ? { ...p, alive: false, wasMafia: mafia } : p)),
    execution: { seat: accused.seat, mafia },
  };
}

/**
 * 처형이 성립하지 않아 밤으로 온 그 밤 단계의 이유 코드(D-34, 22-09). 그날 기록(voteLog)에서 이유 코드만 꺼낸다 —
 * 밤과 예전 판의 저녁 제시어 공개에서만 값을 주므로 아침으로 넘어가면 저절로 사라진다.
 *   night·answerReveal 이 아니거나 그날(n === day ?? 1) 줄이 없음            → 없음
 *   줄에 reason 이 있음                                          → 그 값(찬반 부결 rejected · 지목 동률 tie · 지목 0표 noVotes)
 *   reason 은 없고 cand 에 candidate 가 없음(결선 동점)          → tie 
 *   그 밖(처형이 있었다)                                         → 없음
 * 반환은 새 객체 리터럴이다(키는 reason 하나).
 */
export function noExecutionOf(state: RoomState): { reason: NoExecutionReason } | undefined {
  if (state.phase !== "night" && (state.phase !== "answerReveal" || state.keywordReveal === "beforeDiscussion")) return undefined;
  const entry = (state.voteLog ?? []).find((e) => e.n === (state.day ?? 1));
  if (entry === undefined) return undefined;
  if (entry.reason !== undefined) return { reason: entry.reason };
  if (entry.cand === undefined || entry.cand.candidate !== undefined) return undefined;
  return { reason: "tie" };
}
