// 신고 저장과 보관 기간 정리(결정 0135). 표는 migrations/0003_reports.sql. 모든 값은 바인딩으로 넣는다.
import type { ChatLineWire, ReportReason } from "../shared/protocol";

/** 신고를 보관하는 기간. 개인정보 처리방침(public/privacy.html)에 적은 값과 같아야 한다. */
export const REPORT_KEEP_MS = 30 * 24 * 60 * 60_000;
/** 함께 남기는 최근 채팅 줄 수. */
export const REPORT_LINES = 20;

export interface ReportRow {
  id: string;
  createdAt: number;
  reason: ReportReason;
  room: string;
  phase: string;
  targetName: string;
  reporterName: string;
  lines: { name: string; ch: string; text: string; at: number }[];
}

/** 신고한 사람이 볼 수 있던 줄을 시각순으로 최근 것만. 떠난 좌석의 이름은 비운다. */
export function reportLines(lines: readonly ChatLineWire[], names: ReadonlyMap<number, string>): ReportRow["lines"] {
  return [...lines]
    .sort((a, b) => a.at - b.at)
    .slice(-REPORT_LINES)
    .map((line) => ({ name: names.get(line.seat) ?? "", ch: line.ch, text: line.text, at: line.at }));
}

/** 같은 사람이 같은 대상을 다시 신고하면 처음 것만 남는다. */
export async function insertReport(db: D1Database, row: ReportRow): Promise<void> {
  await db
    .prepare("INSERT OR IGNORE INTO reports (id, created_at, reason, room, phase, target_name, reporter_name, lines) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(row.id, row.createdAt, row.reason, row.room, row.phase, row.targetName, row.reporterName, JSON.stringify(row.lines))
    .run();
}

export async function deleteOldReports(db: D1Database, now: number): Promise<void> {
  await db.prepare("DELETE FROM reports WHERE created_at < ?").bind(now - REPORT_KEEP_MS).run();
}
