// 한 사람이 몇 판을 했는지(결정 0139): 사람끼리 한 판만, 한 판에 한 번만 세고 기기 번호는 어디에도 그대로 남지 않는다.
import { env, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { finishPlay, insertPlay } from "../../worker/gameLog";
import { PLAYER_KEEP_MS, deleteOldPlayers, playerKey } from "../../worker/players";
import { collect, createRoom, joinRoom, nextFrame, seat, send, storedRoom, until } from "./helpers";

type Row = { id: string; first_at: number; last_at: number; games: number; days: number };
const device = (i: number): string => i.toString(16).padStart(32, "0");
const rows = async (): Promise<Row[]> => (await env.DB.prepare("SELECT * FROM players ORDER BY id").all<Row>()).results;
const play = (id: string, bots = 0) => insertPlay(env.DB, { id, started_at: 1, round: 1, players: 4, bots, has_bots: bots > 0 ? 1 : 0 });
const kst = (iso: string): number => Date.parse(`${iso}+09:00`);

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM players"), env.DB.prepare("DELETE FROM plays")]);
});

describe("players 표", () => {
  it("열은 다섯 개뿐이다(닉네임·방·판 id·접속 정보 없음)", async () => {
    const { results } = await env.DB.prepare("PRAGMA table_info(players)").all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual(["id", "first_at", "last_at", "games", "days"]);
  });

  it("같은 판을 두 번 끝내도 한 판이고, 한 판에 같은 기기가 둘이어도 한 판이다", async () => {
    await play("g1");
    await finishPlay(env.DB, "g1", "ended", 100, 0, ["a", "a", "b"]);
    await finishPlay(env.DB, "g1", "abandoned", 200, 0, ["a", "b"]);
    expect(await rows()).toEqual([
      { id: "a", first_at: 100, last_at: 100, games: 1, days: 1 },
      { id: "b", first_at: 100, last_at: 100, games: 1, days: 1 },
    ]);
  });

  it("봇이 있는 판과 기록되지 않은 판은 세지 않는다", async () => {
    await play("g1", 3);
    await finishPlay(env.DB, "g1", "ended", 100, 0, ["a"]);
    await finishPlay(env.DB, "none", "ended", 100, 0, ["a"]);
    expect(await rows()).toEqual([]);
  });

  it("하루는 한국 시각 오전 6시에 바뀐다", async () => {
    const at = [kst("2026-12-26T23:00:00"), kst("2026-12-27T05:59:59"), kst("2026-12-27T06:00:00")];
    const days: number[] = [];
    for (const [i, t] of at.entries()) {
      await play(`g${i}`);
      await finishPlay(env.DB, `g${i}`, "ended", t, 0, ["a"]);
      days.push((await rows())[0]!.days);
    }
    expect(days).toEqual([1, 1, 2]);
    expect((await rows())[0]).toMatchObject({ first_at: at[0], last_at: at[2], games: 3 });
  });

  it("보관 기간이 지난 줄만 지운다", async () => {
    await play("g1");
    await finishPlay(env.DB, "g1", "ended", 1000, 0, ["old"]);
    await play("g2");
    await finishPlay(env.DB, "g2", "ended", 5000, 0, ["new"]);
    await deleteOldPlayers(env.DB, 1001 + PLAYER_KEEP_MS);
    expect((await rows()).map((r) => r.id)).toEqual(["new"]);
  });
});

describe("방에서 세기", () => {
  it("모두 도중에 나간 판도 한 판이고, 기기 번호와 바꾼 값은 프레임·방 상태에 없다", { timeout: 60_000 }, async () => {
    const room = await seat(3, 0, { device });
    const socks = [room.host, ...room.guests.map((g) => g.sock)];
    send(room.host, { t: "start" });
    for (const s of socks) await nextFrame(s, (m) => m.t === "state" && m.view.phase === "assigning");
    const keys = await Promise.all([0, 1, 2, 3].map((i) => playerKey(device(i))));
    const seen = JSON.stringify(await storedRoom(room.code)) + socks.flatMap(collect).join("");
    for (const secret of [...keys, ...[0, 1, 2, 3].map(device)]) expect(seen.includes(secret)).toBe(false);
    for (const s of socks) send(s, { t: "leave" });
    await until("네 사람", async () => (await rows()).length === 4);
    expect((await rows()).map((r) => [r.id, r.games])).toEqual([...keys].sort().map((k) => [k, 1]));
  });

  it("기기 번호가 없거나 모양이 틀려도 들어갈 수 있고 저장하지 않는다", async () => {
    const { code } = await createRoom("방장");
    expect((await joinRoom(code, "철수", "<script>")).status).toBe(200);
    const saved = await runInDurableObject(env.ROOM.getByName(code), async (_i, state) => (await state.storage.list({ prefix: "player:" })).size);
    expect(saved).toBe(0);
  });
});
