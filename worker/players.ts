// 한 사람이 몇 판을 했는지 센다(결정 0139). 표는 migrations/0004_players.sql. 모든 값은 바인딩으로 넣는다.

/** 마지막 판 뒤로 이만큼 지난 줄은 지운다. 개인정보 처리방침(public/privacy.html)에 적은 값과 같아야 한다. */
export const PLAYER_KEEP_MS = 365 * 24 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** 한국 시각 오전 6시(UTC 21시)에 날이 바뀐다 — 밤늦게 이어 한 판은 같은 날이다. */
const DAY_SHIFT_MS = 3 * 60 * 60_000;

/** 기기 번호를 그대로 저장하지 않도록 바꾼 값(SHA-256 hex). */
export async function playerKey(device: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`minifia:player:${device}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * 그 판에 있던 사람마다 한 판을 더하는 문장들. 판이 아직 'started' 이고 봇이 없을 때만 더하므로,
 * 판을 끝내는 문장(finishPlay)보다 앞에 두고 같은 batch 로 돌리면 한 판이 두 번 세지지 않는다.
 */
export function countPlayers(db: D1Database, gameId: string, keys: readonly string[], now: number): D1PreparedStatement[] {
  const day = Math.floor((now + DAY_SHIFT_MS) / DAY_MS);
  const dayStart = day * DAY_MS - DAY_SHIFT_MS;
  return [...new Set(keys)].map((key) =>
    db
      .prepare(
        `INSERT INTO players (id, first_at, last_at)
         SELECT ?1, ?2, ?2 FROM plays WHERE id = ?3 AND status = 'started' AND has_bots = 0
         ON CONFLICT (id) DO UPDATE SET games = games + 1, days = days + (last_at < ?4), last_at = MAX(last_at, excluded.last_at)`,
      )
      .bind(key, now, gameId, dayStart),
  );
}

export async function deleteOldPlayers(db: D1Database, now: number): Promise<void> {
  await db.prepare("DELETE FROM players WHERE last_at < ?").bind(now - PLAYER_KEEP_MS).run();
}
