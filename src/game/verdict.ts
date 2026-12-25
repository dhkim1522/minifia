// 결과 화면 제목·단계 안내가 쓰는 문구만 남았다(08-20, 11-05, 12-01). 후보 공개 시간표·테이블 기하·후광은 v1.0 테이블 화면과 함께, 옛 결과 카드 화면의 연출 시각·요약 줄은 11-05 에 지웠다.
// DOM·현재 시각·난수를 읽지 않는 순수 모듈이다. 이 파일은 역할 문자열(직업 단어)을 만들지 않는다 — 입력은 서버가 모두에게 보낸 공개 타입뿐이다(D-09).
import type { GameWinner, NoExecutionReason } from "../../shared/protocol";

// ---- 문구 정본 ----
// 화면 부품은 문자열을 직접 쓰지 않고 여기서 읽는다.
// 이름(닉네임)은 문자열로만 이어 붙이고 HTML 로 해석하지 않는다(T-04-40). 이름 뒤 '님' 은 받침을 보지 않는다(D-11).
/** 하단 결과 카드에 쓰는 승리 문구 */
export const RESULT_TEXT = {
  title: { citizenWin: "시민 승리", mafiaWin: "마피아 승리" },
  /** 내 편의 결과. 승리 팀보다 먼저 크게 읽힌다(결정 0136) */
  won: "승리했어요",
  lost: "패배했어요",
} as const;

/** 처형 없음 문구(P22-4, D-14): 부결·동점·0표를 이유와 무관하게 같은 글 한 가지로 알린다 — 이유를 구별해 보이지 않는다 */
export function noExecutionText(_reason: NoExecutionReason): string {
  return "처형 없음";
}
/** 처형 없음으로 시작한 밤의 단계 안내 앞에 붙는 접두(aria-live) */
export function noExecutionPrefix(reason: NoExecutionReason): string {
  return `${noExecutionText(reason)}. `;
}

/** 종료 단계 읽기 문구 */
export function endedAnnounce(winner: GameWinner): string {
  return `게임이 끝났어요. ${winner === "citizenWin" ? "시민 팀" : "마피아 팀"} 승리`;
}
/** 승리 배너 제목·부제와 읽기 문구 */
export function winnerText(winner: GameWinner): { title: string; sub: string; announce: string } {
  return winner === "citizenWin"
    ? { title: "시민 팀 승리", sub: "마피아가 모두 탈락했어요", announce: endedAnnounce(winner) }
    : { title: "마피아 팀 승리", sub: "마피아와 남은 시민의 수가 같아졌어요", announce: endedAnnounce(winner) };
}
