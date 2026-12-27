// 사건의 전말(결정 0132): 판 요약에서 다시 볼 장면을 고르는 순수 모듈.
//  - 라운드마다 하나, 최대 셋. 마지막은 항상 승부가 난 순간이라 첫날에 끝난 판도 비지 않는다.
//  - 앞의 둘은 우선순위로 고른다: 마피아를 살려 준 투표 > 마피아의 표로 시민이 쫓겨난 투표 > 의사가 막아 낸 밤 > 경찰이 마피아를 찾은 밤 > 손가락이 가장 많이 몰린 지목.
//  - 읽는 값은 ended 에서만 오는 result 하나다. 진행 중에는 부를 수 없다.
import type { GameResult, SummaryRow } from "../../shared/protocol";
import { pointedOf } from "./dayScene";

export type HighlightKind = "spared" | "framed" | "saved" | "found" | "crowd" | "caught" | "missed" | "lastNight" | "gone";

export interface Highlight {
  /** 며칠째였나(1부터) */
  n: number;
  kind: HighlightKind;
  title: string;
  /** 카메라가 비추는 좌석 */
  focus: number;
  /** 함께 보여 줄 얼굴(좌석 오름차순, focus 제외) */
  faces: number[];
}

/** 장면 하나를 보여 주는 시간 */
export const HIGHLIGHT_MS = 2_800;
export const HIGHLIGHT_MAX = 3;

const PRIORITY: readonly HighlightKind[] = ["spared", "framed", "saved", "found", "crowd"];

type IsMafia = (seat: number) => boolean;
const sorted = (seats: Iterable<number>): number[] => [...seats].sort((a, b) => a - b);

/** 한 라운드에서 가장 볼 만한 장면 하나. 없으면 null */
function pickOf(row: SummaryRow, isMafia: IsMafia): Highlight | null {
  const { n, exec, night, points } = row;
  const votes = exec?.votes ?? [];
  if (exec?.candidate !== undefined) {
    const seat = exec.candidate;
    if (!exec.passed && isMafia(seat)) {
      return { n, kind: "spared", title: "마피아를 살려 줬어요", focus: seat, faces: sorted(votes.filter((v) => !v.agree && v.seat !== seat).map((v) => v.seat)) };
    }
    const mafiaYes = votes.filter((v) => v.agree && isMafia(v.seat)).map((v) => v.seat);
    // 마피아가 던지지 않았으면 과반이 안 됐을 때만 '마피아의 표'라고 부른다
    if (exec.passed && !isMafia(seat) && mafiaYes.length > 0 && (exec.yes - mafiaYes.length) * 2 <= exec.yes + exec.no) {
      return { n, kind: "framed", title: "마피아의 표로 시민이 처형됐어요", focus: seat, faces: sorted(mafiaYes) };
    }
  }
  if (night?.target !== undefined && !night.died) {
    const guard = night.guards?.find((g) => g.target === night.target);
    if (guard !== undefined) return { n, kind: "saved", title: "의사가 살려 냈어요", focus: guard.seat, faces: [night.target].filter((s) => s !== guard.seat) };
  }
  const check = night?.checks?.find((c) => c.isMafia);
  if (check !== undefined) return { n, kind: "found", title: "경찰이 마피아를 찾았어요", focus: check.seat, faces: [check.target] };
  if (points !== undefined) {
    const { seat, votes: count } = pointedOf(points);
    if (seat !== undefined && count >= 2) {
      return { n, kind: "crowd", title: `${count}명이 한 사람을 지목했어요`, focus: seat, faces: sorted(points.filter((p) => p.target === seat && p.seat !== seat).map((p) => p.seat)) };
    }
  }
  return null;
}

/** 승부가 난 순간. 누가 나가서 끝난 판은 남은 사람으로 채운다 */
function lastOf(row: SummaryRow | undefined, result: GameResult, isMafia: IsMafia, isLiving: (seat: number) => boolean): Highlight | null {
  const n = row?.n ?? 1;
  const night = row?.night;
  if (result.winner === "mafiaWin" && night?.died && night.target !== undefined) {
    return { n, kind: "lastNight", title: "마지막 밤", focus: night.target, faces: sorted(result.seats.filter((s) => isMafia(s.seat) && isLiving(s.seat)).map((s) => s.seat)) };
  }
  const exec = row?.exec;
  if (night === undefined && exec?.passed && exec.candidate !== undefined) {
    const seat = exec.candidate;
    const faces = sorted((exec.votes ?? []).filter((v) => v.agree && v.seat !== seat).map((v) => v.seat));
    if (result.winner === "citizenWin" && isMafia(seat)) return { n, kind: "caught", title: "마지막 마피아를 잡았어요", focus: seat, faces };
    if (result.winner === "mafiaWin" && !isMafia(seat)) return { n, kind: "missed", title: "마지막 투표에서 시민을 처형했어요", focus: seat, faces };
  }
  const mafiaWon = result.winner === "mafiaWin";
  const team = result.seats.filter((s) => isMafia(s.seat) === mafiaWon).map((s) => s.seat);
  const living = team.filter(isLiving);
  const focus = living[0] ?? team[0];
  if (focus === undefined) return null;
  return { n, kind: "gone", title: mafiaWon ? "마피아가 끝까지 살아남았어요" : "마피아가 게임을 떠났어요", focus, faces: sorted(living.filter((s) => s !== focus)) };
}

export function highlightsOf(result: GameResult, isLiving: (seat: number) => boolean): Highlight[] {
  const mafia = new Set(result.seats.filter((s) => s.job === "mafia").map((s) => s.seat));
  const isMafia: IsMafia = (seat) => mafia.has(seat);
  const rows = [...result.summary].sort((a, b) => a.n - b.n);
  const last = rows.at(-1);
  const best = rows.slice(0, -1)
    .map((row) => pickOf(row, isMafia))
    .filter((h): h is Highlight => h !== null)
    .sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind) || a.n - b.n)
    .slice(0, HIGHLIGHT_MAX - 1)
    .sort((a, b) => a.n - b.n);
  const final = lastOf(last, result, isMafia, isLiving);
  return final === null ? best : [...best, final];
}
