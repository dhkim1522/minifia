// 판 기록 한 줄 넣기(23-10, 결정 0089-16·21, D-16). 행 모양은 shared/game/gameLog.ts, 표는 migrations/0001_games.sql.
// 모든 값은 바인딩으로 넣는다 — SQL 문자열에 값을 끼워 넣지 않는다(T-23-37).
// INSERT OR IGNORE: 같은 판 id 가 두 번 와도 한 줄이다. CHECK 위반도 에러 없이 버려지므로 행 만들기가 승리 진영을 mafia|citizen 으로만 만든다.
import type { GameRow, PlayRow } from "../shared/game/gameLog";
import { countPlayers } from "./players";

const INSERT_SQL =
  "INSERT OR IGNORE INTO games (id, ended_at, winner, caught_day, first_day_caught, genre, word, probe_success, players, bots, has_bots, duration_s, left_count, note_count, no_answer_count, tutorial) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

export async function insertGame(db: D1Database, row: GameRow): Promise<void> {
  await db
    .prepare(INSERT_SQL)
    .bind(
      row.id,
      row.ended_at,
      row.winner,
      row.caught_day,
      row.first_day_caught,
      row.genre,
      row.word,
      row.probe_success,
      row.players,
      row.bots,
      row.has_bots,
      row.duration_s,
      row.left_count,
      row.note_count,
      row.no_answer_count,
      row.tutorial,
    )
    .run();
}

/** 시작한 판 한 줄(migrations/0002_plays.sql). 같은 판 id 가 두 번 와도 한 줄이다. */
export async function insertPlay(db: D1Database, row: PlayRow): Promise<void> {
  await db
    .prepare("INSERT OR IGNORE INTO plays (id, started_at, round, players, bots, has_bots) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(row.id, row.started_at, row.round, row.players, row.bots, row.has_bots)
    .run();
}

/** 판이 끝났거나(ended) 사람이 모두 빠져 방이 닫혔다(abandoned). 이미 끝난 줄은 바꾸지 않는다. players 는 그 판에 있던 사람의 값이고 함께 한 판씩 더한다(결정 0139). */
export async function finishPlay(db: D1Database, id: string, status: "ended" | "abandoned", finishedAt: number, leftCount: number, players: readonly string[] = []): Promise<void> {
  const finish = db
    .prepare("UPDATE plays SET status = ?, finished_at = ?, left_count = ? WHERE id = ? AND status = 'started'")
    .bind(status, finishedAt, leftCount, id);
  await db.batch([...countPlayers(db, id, players, finishedAt), finish]);
}

/** 화면 오류 한 번. 방 코드만 알면 부를 수 있는 주소라 한 판에 99 까지만 센다. */
export async function countFault(db: D1Database, id: string): Promise<void> {
  await db.prepare("UPDATE plays SET fault_count = fault_count + 1 WHERE id = ? AND fault_count < 99").bind(id).run();
}
