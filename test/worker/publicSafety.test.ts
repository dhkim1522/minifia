import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../../worker/index";
import { addressKey, humanCheckKey, overLimit, sameOrigin } from "../../worker/guard";
import { REPORT_KEEP_MS, deleteOldReports } from "../../worker/reports";
import { closed, connect, editRoom, flat, joinRoom, lastViewOf, mark, nextFrame, seat, send, settle } from "./helpers";

// 공개 준비(결정 0135): 내보내기, 신고, 출처 확인, 연결 수.

describe("내보내기", () => {
  it("대기실의 방장은 접속 중인 사람을 내보내고 그 소켓은 kicked 로 닫힌다", async () => {
    const s = await seat(2, 0);
    send(s.host, { t: "kick", seat: s.guests[0]!.seat });
    expect(await closed(s.guests[0]!.sock)).toMatch(/kicked/);
    expect((await nextFrame(s.host, (m) => m.t === "state" && m.view.players.length === 2)).t).toBe("state");
  });

  it("게임 중에는 과반이 눌러야 나가고, 대상에게는 투표가 보이지 않는다", async () => {
    const s = await seat(4, 0);
    await editRoom(s.code, (r) => ({ ...r, phase: "discussion" }));
    const target = s.guests[3]!;
    const from = mark(target.sock);
    send(s.host, { t: "expel", seat: target.seat, on: true });
    const seen = await nextFrame(s.host, (m) => m.t === "state" && m.view.me.expel !== undefined);
    expect(seen.t === "state" && seen.view.me.expel).toEqual([{ seat: target.seat, n: 1, need: 3, mine: true }]);
    send(s.guests[0]!.sock, { t: "expel", seat: target.seat, on: true });
    expect((await settle(target.sock, from)).map(flat).join("")).not.toContain("expel");
    send(s.guests[1]!.sock, { t: "expel", seat: target.seat, on: true });
    expect(await closed(target.sock)).toMatch(/kicked/);
    await settle(s.host, 0);
    expect(lastViewOf(s.host).me.expel).toBeUndefined();
  });
});

describe("신고", () => {
  it("이유와 최근 채팅을 한 번만 남기고, 보관 기간이 지나면 지운다", async () => {
    const s = await seat(2, 0);
    const bad = s.guests[0]!;
    send(bad.sock, { t: "chat", text: "못된 말", pk: "1:0:lobby" });
    await nextFrame(s.host, (m) => m.t === "chat");
    for (let i = 0; i < 2; i += 1) {
      send(s.host, { t: "report", seat: bad.seat, reason: "abuse" });
      expect(await nextFrame(s.host, (m) => m.t === "reported")).toEqual({ t: "reported", ok: true });
    }
    const rows = async () => (await env.DB.prepare("SELECT * FROM reports WHERE room = ?").bind(s.code).all<Record<string, unknown>>()).results;
    const [row, ...rest] = await rows();
    expect(rest).toHaveLength(0);
    expect(row).toMatchObject({ reason: "abuse", phase: "lobby", target_name: "손님0", reporter_name: "방장" });
    expect(String(row!.lines)).toContain("못된 말");
    expect(JSON.stringify(row)).not.toContain(s.hostToken);
    await deleteOldReports(env.DB, Date.now() + REPORT_KEEP_MS + 1000);
    expect(await rows()).toHaveLength(0);
  });

  it("자기 자신은 신고할 수 없다", async () => {
    const s = await seat(1, 0);
    send(s.host, { t: "report", seat: 0, reason: "name" });
    expect(await nextFrame(s.host, (m) => m.t === "error")).toEqual({ t: "error", code: "BAD_MESSAGE" });
  });
});

describe("요청 확인", () => {
  it("IPv6 는 앞 64비트로 묶고 이 PC 안의 요청은 세지 않는다", () => {
    expect(addressKey("2001:db8:1:2:aaaa::1")).toBe(addressKey("2001:db8:1:2:bbbb:1:2:3"));
    expect(addressKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(addressKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    for (const ip of [null, "", "::1", "127.0.0.1"]) expect(addressKey(ip)).toBeNull();
  });

  it("다른 사이트에서 온 요청만 거절한다", () => {
    const from = (origin?: string) => new Request("https://game.example/api/rooms", origin === undefined ? {} : { headers: { origin } });
    expect(sameOrigin(from())).toBe(true);
    expect(sameOrigin(from("https://game.example"))).toBe(true);
    expect(sameOrigin(from("https://evil.example"))).toBe(false);
    expect(sameOrigin(from("null"))).toBe(false);
  });

  it("세는 쪽이 고장 나면 막지 않는다", async () => {
    const req = new Request("https://game.example/", { headers: { "cf-connecting-ip": "203.0.113.7" } });
    const limiter = (limit: () => Promise<{ success: boolean }>) => ({ limit }) as unknown as RateLimit;
    expect(await overLimit(limiter(async () => ({ success: false })), req)).toBe(true);
    expect(await overLimit(limiter(async () => ({ success: true })), req)).toBe(false);
    expect(await overLimit(limiter(async () => Promise.reject(new Error("down"))), req)).toBe(false);
    expect(await overLimit(undefined, req)).toBe(false);
  });

  it("다른 사이트가 보낸 방 만들기는 403, 거친 이름은 400", async () => {
    const make = (origin: string, nickname: string) =>
      exports.default.fetch("http://x/api/rooms", { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ nickname }) });
    expect((await make("http://evil.example", "민수")).status).toBe(403);
    expect((await make("http://x", "병신")).status).toBe(400);
    expect((await make("http://x", "민수")).status).toBe(201);
  });

  it("인사하지 않은 연결이 가득 차도 새 사람이 들어온다", async () => {
    const s = await seat(0, 0);
    const idle = [];
    for (let i = 0; i < 23; i += 1) idle.push(await connect(s.code));
    const dropped = Promise.race(idle.map((sock) => closed(sock)));
    await connect(s.code);
    expect(await dropped).toMatch(/1013|busy/);
    expect((await joinRoom(s.code, "민수")).status).toBe(200);
    expect(s.host.frames.length).toBeGreaterThan(0);
  });
});

describe("점검과 사람 확인", () => {
  afterEach(() => vi.unstubAllGlobals());
  const make = (over: object, body: object = {}) =>
    worker.fetch!(
      new Request("http://x/api/rooms", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nickname: "민수", ...body }) }) as never,
      { ...env, ...over } as Env,
    );

  it("점검 중에는 새 방을 만들지 않지만 있던 방에는 들어간다", async () => {
    const { code } = await seat(0, 0);
    const res = await make({ MAINTENANCE: "1" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "MAINTENANCE" });
    const join = await worker.fetch!(
      new Request(`http://x/api/rooms/${code}/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nickname: "서준" }) }) as never,
      { ...env, MAINTENANCE: "1" } as unknown as Env,
    );
    expect(join.status).toBe(200);
  });

  it("키 두 개가 모두 있을 때만 켜지고, 확인 값이 맞아야 방이 생긴다", async () => {
    expect(humanCheckKey({ ...env, TURNSTILE_SITE_KEY: "site" } as unknown as Env)).toBeNull();
    const on = { TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET: "secret" };
    const asked = await make(on);
    expect(asked.status).toBe(403);
    expect(await asked.json()).toMatchObject({ error: "HUMAN_CHECK", siteKey: "site" });
    const verify = vi.fn(async () => Response.json({ success: false }));
    vi.stubGlobal("fetch", verify);
    expect((await make(on, { human: "token" })).status).toBe(403);
    verify.mockImplementation(async () => Response.json({ success: true }));
    expect((await make(on, { human: "token" })).status).toBe(201);
    expect(verify).toHaveBeenCalledTimes(2);
  });
});
