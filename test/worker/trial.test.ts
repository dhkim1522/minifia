// 심판의 날 DO 시험(결정 0130): 토론 → 동시 지목(고르기·공개) → 최후 변론 → 생사 투표(던지기·공개) → 처형 → 밤을 실제 방과 소켓 프레임으로 본다.
// 시험 이름은 결정 0130 의 문장에서 가져왔다. 순수 규칙(집계·과반)은 test/unit 이 보고, 여기서는 누가 무엇을 언제 받는지와 저장·알람을 본다.
// 실패 출력은 한 줄이어야 해서(TAP) 프레임 목록은 summary() 한 줄 문자열로 비교한다.
import { describe, expect, it } from "vitest";
import type { RoomView, ServerMessage } from "../../shared/protocol";
import { AWAY_MS, DROP_MS } from "../../shared/game/continuity";
import { EARLY_GRACE_MS } from "../../shared/game/early";
import {
  DEFENSE_MS, DISCUSSION_MS, PHASE_DEFS, POINT_COUNTDOWN_MS, POINT_PICK_MS, POINT_REVEAL_MS, VERDICT_CAST_MS, VERDICT_REVEAL_MS, VERDICT_SPARED_MS,
} from "../../shared/game/phases";
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm } from "cloudflare:test";
import {
  advanceTo, alarmOf, chatMsg, chatsOf, closePhase, connect, editRoom, emoteSend, emotesOf, endAs, everyoneAt, executeSeat, flushWorld, hello, killSeats, lastViewOf, layOf,
  mapPlayers, mark, openDiscussionSkip, pointAll, pointAs, segEndsBySeat, send, settle, startedGame, storedRoom, summary, toPhase, until, verdictAll, verdictAs, withRole, worldFramesOf,
} from "./helpers";
import type { Actor, Game, TestSocket } from "./helpers";

const viewsOf = (msgs: ServerMessage[]): RoomView[] =>
  msgs.filter((m): m is Extract<ServerMessage, { t: "state" }> => m.t === "state").map((m) => m.view);

/** act 가 메시지를 보내면 모든 소켓이 받은 프레임을 소켓 순서대로 돌려준다(보내기 전 mark → ping/pong 사이에 낀 프레임). */
async function castAll(g: Game, act: () => void): Promise<ServerMessage[][]> {
  const marks = g.socks.map(mark);
  act();
  const out: ServerMessage[][] = [];
  for (let i = 0; i < g.socks.length; i += 1) out.push(await settle(g.socks[i]!, marks[i]!));
  return out;
}

/** 소켓 순서대로 프레임 요약을 공백으로 이은 한 줄. */
const lines = (frames: ServerMessage[][]): string => frames.map(summary).join(" ");

/** 소켓마다 한 줄: 보낸 사람 자리에만 mine, 나머지는 rest. */
const only = (g: Game, who: Actor, mine: string, rest = "[]"): string => g.actors.map((a) => (a === who ? mine : rest)).join(" ");

/** 모든 소켓의 마지막 view. */
const lastViews = (g: Game): RoomView[] => g.socks.map((s) => lastViewOf(s));

/** 모든 소켓이 같은 값을 보는지: 소켓별 값을 하나로 접은 집합. */
const seen = (g: Game, pick: (v: RoomView) => unknown): string[] => [...new Set(lastViews(g).map((v) => JSON.stringify(pick(v)) ?? "없음"))];

interface StoredFlow {
  phase: string;
  phaseEndsAt: number;
  day?: number;
  winner?: string;
  pointing?: unknown;
  verdict?: { candidate?: number; count?: unknown };
  execution?: unknown;
  voteLog?: Array<Record<string, unknown>>;
  players: Array<{ id: string; seat: number; alive?: boolean; away?: boolean; gone?: boolean; connected?: boolean; nominate?: number; verdictVote?: boolean }>;
}

const stored = async (code: string): Promise<StoredFlow> => (await storedRoom(code)) as unknown as StoredFlow;

const seatIn = (room: StoredFlow, seatNo: number): StoredFlow["players"][number] => room.players.find((p) => p.seat === seatNo)!;

/** 저장된 방에서 좌석별 지목 값(서버 전용 nominate). */
const nominates = async (code: string): Promise<string> =>
  [...(await stored(code)).players].sort((a, b) => a.seat - b.seat).map((p) => `${p.seat}:${p.nominate ?? "-"}`).join(" ");

/** 모든 소켓을 flush 한다(서버가 단계 진입으로 보낸 프레임이 모두 도착해 관찰 구간 앞에 놓이게). */
async function settleAll(g: Game): Promise<void> {
  for (const sock of g.socks) await settle(sock, mark(sock));
}

/** 마감 하나를 넘기고 모든 소켓을 flush 한다. 넘긴 마감 시각을 돌려준다. */
async function step(g: Game): Promise<number> {
  const deadline = await closePhase(g.code);
  await settleAll(g);
  return deadline;
}

/** 마감을 ago ms 전으로 당기고 알람을 한 번 돌린다(단계 하나 이상이 넘어간다). 당긴 마감 시각을 돌려준다. */
async function dueAgo(code: string, ago: number): Promise<number> {
  const at = Date.now() - ago;
  await editRoom(code, (room) => ({ ...room, phaseEndsAt: at }));
  expect(await runDurableObjectAlarm(env.ROOM.getByName(code))).toBe(true);
  return at;
}

/** 고르기 구간의 4명 판(guests 로 바꿀 수 있다). actors[0] 은 방장이다. */
const pickRoom = (guests = 3): Promise<Game> => startedGame("nomination", guests);

/** 시민 편 한 명이 지목당해 변론하는 판. accused = 변론자, others = 나머지 산 사람. */
async function defenseRoom(guests = 4): Promise<{ g: Game; accused: Actor; others: Actor[] }> {
  const g = await pickRoom(guests);
  const accused = withRole(g, "citizen")[0]!;
  await pointAll(g.code, g.actors, everyoneAt(g.actors, accused.seat));
  await settleAll(g);
  expect((await stored(g.code)).phase).toBe("defense");
  return { g, accused, others: g.actors.filter((a) => a !== accused) };
}

/** defenseRoom 에서 변론을 넘겨 던지기 구간에 넣은 판. */
async function castRoom(guests = 4): Promise<{ g: Game; accused: Actor; others: Actor[] }> {
  const room = await defenseRoom(guests);
  await step(room.g);
  expect((await stored(room.g.code)).phase).toBe("verdict");
  return room;
}

/** 소켓을 닫고 서버가 끊김을 저장할 때까지 기다린다. */
async function dropSocket(code: string, who: Actor): Promise<void> {
  who.sock.ws.close(1000, "drop");
  await who.sock.closedPromise;
  await until("끊김 저장", async () => seatIn(await stored(code), who.seat).connected === false);
}

/** 끊긴 시각을 ago ms 전으로 옮긴다. */
const goneFor = (code: string, who: Actor, ago: number): Promise<void> =>
  editRoom(code, (room) => mapPlayers(room, (p) => (p.seat === who.seat ? { ...p, connected: false, connId: null, disconnectedAt: Date.now() - ago } : p)));

// ---- 동시 지목 ----

describe("동시 지목 — 고르기 (결정 0130-2)", () => {
  it("들어서면 모든 소켓이 고른 사람 0명·자리에 있는 산 사람 4명과 같은 마감을 받고, 지목 줄은 없다", async () => {
    const g = await pickRoom();
    const room = await stored(g.code);
    expect(room.pointing).toEqual({ step: "pick" });
    expect(seen(g, (v) => v.day?.picked)).toEqual(['{"count":0,"total":4}']);
    expect(seen(g, (v) => [v.phase, v.phaseDurationMs, v.phaseEndsAt])).toEqual([JSON.stringify(["nomination", POINT_PICK_MS, room.phaseEndsAt])]);
    expect(lastViews(g).some((v) => Object.hasOwn(v.day!, "points") || Object.hasOwn(v.me, "point"))).toBe(false);
  }, 40_000);

  it("처음 고르면 네 소켓 모두 한 프레임씩 고른 사람 수만 받고, 누구를 골랐는지는 본인만 안다", async () => {
    const g = await pickRoom();
    const [a, b] = [g.actors[1]!, g.actors[2]!];
    const frames = await castAll(g, () => pointAs(a.sock, b.seat));
    expect(lines(frames)).toBe("[state:nomination] [state:nomination] [state:nomination] [state:nomination]");
    expect(seen(g, (v) => v.day?.picked)).toEqual(['{"count":1,"total":4}']);
    expect(lastViews(g).some((v) => Object.hasOwn(v.day!, "points"))).toBe(false);
    expect(lastViews(g).map((v) => String(v.me.point)).join(" ")).toBe(only(g, a, String(b.seat), "undefined"));
  }, 40_000);

  it("마감까지 바꿀 수 있고, 바꾼 선택은 본인에게만 간다. 같은 사람을 다시 고르면 프레임이 없다", async () => {
    const g = await pickRoom();
    const [a, b, c] = [g.actors[1]!, g.actors[2]!, g.actors[3]!];
    await castAll(g, () => pointAs(a.sock, b.seat));
    expect(lines(await castAll(g, () => pointAs(a.sock, c.seat)))).toBe(only(g, a, "[state:nomination]"));
    expect(lastViewOf(a.sock).me.point).toBe(c.seat);
    expect(seatIn(await stored(g.code), a.seat).nominate).toBe(c.seat);
    expect(lines(await castAll(g, () => pointAs(a.sock, c.seat)))).toBe("[] [] [] []");
  }, 40_000);

  it("자기 자신과 탈락자는 고를 수 없고 탈락자는 고르지 못한다: 보낸 소켓만 BAD_MESSAGE 를 받고 저장은 그대로다", async () => {
    const g = await pickRoom(4);
    const [a, ghost] = [g.actors[1]!, withRole(g, "citizen").find((x) => x !== g.actors[1])!];
    await killSeats(g, [ghost.seat]);
    await settleAll(g);
    const before = await nominates(g.code);
    for (const [who, target] of [[a, a.seat], [a, ghost.seat], [ghost, a.seat]] as const) {
      expect(lines(await castAll(g, () => pointAs(who.sock, target)))).toBe(only(g, who, "[error:BAD_MESSAGE,state:nomination]"));
    }
    expect(await nominates(g.code)).toBe(before);
  }, 40_000);

  it("모두 고르면 셋·둘·하나만 남기고 마감이 당겨지고 알람도 따라온다. 그 뒤 바꿔도 마감은 그대로다", async () => {
    const g = await pickRoom();
    const [s0, s1, s2, s3] = g.actors as [Actor, Actor, Actor, Actor];
    const planned = (await stored(g.code)).phaseEndsAt;
    for (const a of [s1, s2, s3]) await castAll(g, () => pointAs(a.sock, s0.seat));
    expect((await stored(g.code)).phaseEndsAt).toBe(planned);
    const before = Date.now();
    await castAll(g, () => pointAs(s0.sock, s1.seat));
    const early = (await stored(g.code)).phaseEndsAt;
    expect(early < planned && early >= before + POINT_COUNTDOWN_MS && early <= Date.now() + POINT_COUNTDOWN_MS).toBe(true);
    expect(await alarmOf(g.code)).toBe(early);
    expect(seen(g, (v) => v.phaseEndsAt)).toEqual([String(early)]);
    expect(lines(await castAll(g, () => pointAs(s0.sock, s2.seat)))).toBe(only(g, s0, "[state:nomination]"));
    expect((await stored(g.code)).phaseEndsAt).toBe(early);
  }, 40_000);

  it("지목 단계가 아니면 보낸 소켓만 WRONG_PHASE 를 받는다", async () => {
    const g = await startedGame("discussion", 3);
    const a = g.actors[1]!;
    expect(lines(await castAll(g, () => pointAs(a.sock, g.actors[2]!.seat)))).toBe(only(g, a, "[error:WRONG_PHASE,state:discussion]"));
  });

  it("옛 투표 메시지, 덧붙은 키, 범위 밖 좌석은 보낸 소켓만 BAD_MESSAGE 를 받고 저장은 그대로다", async () => {
    const g = await pickRoom();
    const a = g.actors[1]!;
    const before = await nominates(g.code);
    for (const msg of [{ t: "execVote", agree: true }, { t: "candidateVote", target: 0 }, { t: "point", target: g.actors[2]!.seat, seat: 1 }, { t: "point", target: 8 }]) {
      expect(lines(await castAll(g, () => send(a.sock, msg)))).toBe(only(g, a, "[error:BAD_MESSAGE]"));
    }
    expect(await nominates(g.code)).toBe(before);
  }, 40_000);
});

describe("동시 지목 — 공개와 집계 (결정 0130-2)", () => {
  it("고르기 마감에 모든 소켓이 같은 지목 줄을 한꺼번에 받는다. 공개 중에는 더 고를 수 없다", async () => {
    const g = await pickRoom();
    const [a, b, c] = [g.actors[0]!, g.actors[1]!, g.actors[2]!];
    await castAll(g, () => {
      pointAs(a.sock, b.seat);
      pointAs(b.sock, c.seat);
    });
    const deadline = await step(g);
    const want = [{ seat: a.seat, target: b.seat }, { seat: b.seat, target: c.seat }].sort((x, y) => x.seat - y.seat);
    expect(seen(g, (v) => v.day?.points)).toEqual([JSON.stringify(want)]);
    expect(seen(g, (v) => [v.phase, v.phaseDurationMs, v.phaseEndsAt])).toEqual([JSON.stringify(["nomination", POINT_REVEAL_MS, deadline + POINT_REVEAL_MS])]);
    expect(lastViews(g).some((v) => Object.hasOwn(v.day!, "picked"))).toBe(false);
    const late = g.actors[3]!;
    expect(lines(await castAll(g, () => pointAs(late.sock, a.seat)))).toBe(only(g, late, "[error:WRONG_PHASE,state:nomination]"));
    expect(seen(g, (v) => v.day?.points)).toEqual([JSON.stringify(want)]);
  }, 40_000);

  it("가장 많이 가리킨 사람이 한 명이면 그 사람이 15초 동안 변론한다", async () => {
    const { g, accused } = await defenseRoom();
    expect(seen(g, (v) => [v.phase, v.phaseDurationMs, v.day?.candidate])).toEqual([JSON.stringify(["defense", DEFENSE_MS, accused.seat])]);
  }, 40_000);

  it.each([
    ["동률이면", "tie"],
    ["아무도 고르지 않았으면", "noVotes"],
  ] as const)("%s 처형 없이 밤이고 모두 같은 이유를 받는다. 이유는 아침에 사라진다", async (_label, reason) => {
    const g = await pickRoom();
    const [s0, s1, s2, s3] = g.actors.map((a) => a.seat) as [number, number, number, number];
    await pointAll(g.code, g.actors, reason === "tie" ? { [s0]: s2, [s1]: s2, [s2]: s0, [s3]: s0 } : {});
    await settleAll(g);
    const night = await stored(g.code);
    expect(night.phase).toBe("night");
    expect(night.players.every((p) => p.alive !== false)).toBe(true);
    expect(seen(g, (v) => v.day?.noExecution)).toEqual([JSON.stringify({ reason })]);
    await step(g);
    expect(lastViews(g).some((v) => Object.hasOwn(v.day!, "noExecution"))).toBe(false);
  }, 60_000);
});

// ---- 최후 변론 ----

describe("최후 변론 (결정 0130-3)", () => {
  it("지목당한 사람의 채팅은 모두가 받고, 다른 산 사람의 채팅은 본인만 거절을 받는다", async () => {
    const { g, accused, others } = await defenseRoom();
    const said = await castAll(g, () => send(accused.sock, chatMsg(accused.sock, "저 아니에요")));
    expect(said.map((f) => chatsOf(f).map((c) => `${c.seat}/${c.text}`).join(",")).join("|")).toBe(Array(5).fill(`${accused.seat}/저 아니에요`).join("|"));
    for (const other of others) {
      const refused = await castAll(g, () => send(other.sock, chatMsg(other.sock, "거짓말이야")));
      expect(refused.flatMap(chatsOf).length).toBe(0);
      expect(refused.map((f) => f.some((m) => m.t === "chatReject")).join(" ")).toBe(only(g, other, "true", "false"));
    }
  }, 60_000);

  it("지목당한 사람의 몸동작은 모두가 받고, 다른 산 사람의 몸동작은 어느 소켓에도 가지 않는다", async () => {
    const { g, accused, others } = await defenseRoom();
    const moved = await castAll(g, () => emoteSend(accused.sock, "deny"));
    expect(moved.map((f) => emotesOf(f).map((e) => `${e.seat}/${e.id}`).join(",")).join("|")).toBe(Array(5).fill(`${accused.seat}/deny`).join("|"));
    for (const other of others) expect(lines(await castAll(g, () => emoteSend(other.sock, "point")))).toBe("[] [] [] [] []");
  }, 60_000);

  it("탈락자끼리의 대화와 몸동작은 그대로다: 탈락자만 받고 산 사람에게는 아무 프레임도 없다", async () => {
    const { g, accused } = await defenseRoom(5);
    const ghosts = [withRole(g, "doctor")[0]!, withRole(g, "citizen").find((a) => a !== accused)!];
    await killSeats(g, ghosts.map((a) => a.seat));
    await settleAll(g);
    const said = await castAll(g, () => send(ghosts[0]!.sock, chatMsg(ghosts[0]!.sock, "범인 봤어")));
    expect(said.map((f) => chatsOf(f).map((c) => `${c.ch}/${c.text}`).join(",")).join("|")).toBe(g.actors.map((a) => (ghosts.includes(a) ? "ghost/범인 봤어" : "")).join("|"));
    const moved = await castAll(g, () => emoteSend(ghosts[0]!.sock, "cry"));
    expect(moved.map((f) => emotesOf(f).length).join(" ")).toBe(g.actors.map((a) => (ghosts.includes(a) ? 1 : 0)).join(" "));
    for (const frames of [said, moved]) expect(frames.filter((_, i) => !ghosts.includes(g.actors[i]!)).every((f) => f.length === 0)).toBe(true);
  }, 60_000);

  it("변론이 끝나면 모두 다시 말할 수 있는 생사 투표다", async () => {
    const { g, others } = await castRoom();
    const said = await castAll(g, () => send(others[0]!.sock, chatMsg(others[0]!.sock, "나는 믿어")));
    expect(said.map((f) => chatsOf(f).length).join(" ")).toBe("1 1 1 1 1");
  }, 60_000);
});

// ---- 생사 투표 ----

describe("생사 투표 — 던지기 (결정 0130-4)", () => {
  it("던지면 모든 소켓이 던진 좌석만 받고, 무엇을 던졌는지는 본인만 본다", async () => {
    const { g, others } = await castRoom();
    const a = others[1]!;
    expect(seen(g, (v) => [v.day?.voted, v.phaseDurationMs])).toEqual([JSON.stringify([[], VERDICT_CAST_MS])]);
    const frames = await castAll(g, () => verdictAs(a.sock, true));
    expect(lines(frames)).toBe(Array(5).fill("[state:verdict]").join(" "));
    expect(seen(g, (v) => v.day?.voted)).toEqual([JSON.stringify([a.seat])]);
    expect(lastViews(g).some((v) => Object.hasOwn(v.day!, "verdictCount"))).toBe(false);
    expect(lastViews(g).map((v) => String(v.me.verdictVote)).join(" ")).toBe(only(g, a, "true", "undefined"));
  }, 60_000);

  it("바꾼 표는 본인에게만 가고, 같은 표를 다시 보내면 프레임이 없다", async () => {
    const { g, others } = await castRoom();
    const a = others[1]!;
    await castAll(g, () => verdictAs(a.sock, true));
    expect(lines(await castAll(g, () => verdictAs(a.sock, false)))).toBe(only(g, a, "[state:verdict]"));
    expect(lastViewOf(a.sock).me.verdictVote).toBe(false);
    expect(lines(await castAll(g, () => verdictAs(a.sock, false)))).toBe("[] [] [] [] []");
  }, 60_000);

  it("지목당한 사람과 탈락자는 던지지 못한다", async () => {
    const { g, accused, others } = await castRoom();
    const ghost = others.find((a) => a.role !== "mafia")!;
    await killSeats(g, [ghost.seat]);
    await settleAll(g);
    for (const who of [accused, ghost]) {
      expect(lines(await castAll(g, () => verdictAs(who.sock, true)))).toBe(only(g, who, "[error:BAD_MESSAGE,state:verdict]"));
    }
    expect((await stored(g.code)).players.some((p) => p.verdictVote !== undefined)).toBe(false);
  }, 60_000);

  it("던질 수 있는 사람이 모두 던지면 일찍 넘어가고, 바꿔도 마감은 늘지 않는다", async () => {
    const { g, others } = await castRoom();
    const planned = (await stored(g.code)).phaseEndsAt;
    const before = Date.now();
    await castAll(g, () => others.forEach((a) => verdictAs(a.sock, true)));
    const early = (await stored(g.code)).phaseEndsAt;
    expect(early < planned && early >= before + EARLY_GRACE_MS && early <= Date.now() + EARLY_GRACE_MS).toBe(true);
    expect(await alarmOf(g.code)).toBe(early);
    expect(lines(await castAll(g, () => verdictAs(others[0]!.sock, false)))).toBe(only(g, others[0]!, "[state:verdict]"));
    expect((await stored(g.code)).phaseEndsAt).toBe(early);
  }, 60_000);
});

describe("생사 투표 — 공개와 집계 (결정 0130-4)", () => {
  it("공개 구간에는 처형·살린다 표 수만 온다. 누르지 않은 사람은 살리는 쪽이고, 더 던질 수 없다", async () => {
    const { g, others } = await castRoom();
    await castAll(g, () => others.slice(0, 3).forEach((a) => verdictAs(a.sock, true)));
    const deadline = await step(g);
    expect(seen(g, (v) => v.day?.verdictCount)).toEqual(['{"yes":3,"no":1,"passed":true}']);
    expect(seen(g, (v) => [v.phase, v.phaseEndsAt])).toEqual([JSON.stringify(["verdict", deadline + VERDICT_REVEAL_MS])]);
    const late = others[3]!;
    expect(lines(await castAll(g, () => verdictAs(late.sock, true)))).toBe(only(g, late, "[error:WRONG_PHASE,state:verdict]"));
  }, 60_000);

  it("절반만 처형을 고르면 살아난다: 아무도 탈락하지 않고 처형 없이 밤이며 정체는 아무도 받지 않는다", async () => {
    const { g, accused, others } = await castRoom();
    await castAll(g, () => others.forEach((a, i) => verdictAs(a.sock, i < 2)));
    const deadline = await step(g);
    expect(seen(g, (v) => v.day?.verdictCount)).toEqual(['{"yes":2,"no":2,"passed":false}']);
    expect((await stored(g.code)).phaseEndsAt).toBe(deadline + VERDICT_SPARED_MS);
    await step(g);
    const night = await stored(g.code);
    expect(night.phase).toBe("night");
    expect(night.players.every((p) => p.alive !== false)).toBe(true);
    expect(seen(g, (v) => v.day?.noExecution)).toEqual(['{"reason":"rejected"}']);
    expect(seen(g, (v) => v.players.find((p) => p.seat === accused.seat)?.wasMafia)).toEqual(["없음"]);
  }, 60_000);

  it("아무도 던지지 않으면 살아난다", async () => {
    const { g, others } = await castRoom();
    await step(g);
    expect(seen(g, (v) => v.day?.verdictCount)).toEqual([JSON.stringify({ yes: 0, no: others.length, passed: false })]);
  }, 60_000);

  it("자리 비움은 과반을 셀 때 빠진다: 네 명 중 한 명이 비면 둘만 골라도 처형이다", async () => {
    const { g, others } = await castRoom();
    await editRoom(g.code, (room) => mapPlayers(room, (p) => (p.seat === others[3]!.seat ? { ...p, away: true } : p)));
    await settleAll(g);
    await castAll(g, () => others.slice(0, 2).forEach((a) => verdictAs(a.sock, true)));
    await step(g);
    expect(seen(g, (v) => v.day?.verdictCount)).toEqual(['{"yes":2,"no":1,"passed":true}']);
  }, 60_000);
});

// ---- 처형 ----

describe("처형 (결정 0130-5)", () => {
  it.each(["citizen", "mafia"] as const)("처형된 %s 는 마피아였는지만 모두에게 공개되고, 그 값은 밤에도 남는다", async (role) => {
    const g = await pickRoom(5); // 마피아 둘 — 한 명이 처형돼도 판이 이어진다
    const accused = withRole(g, role)[0]!;
    await executeSeat(g.code, g.actors, accused.seat);
    await settleAll(g);
    const room = await stored(g.code);
    expect(room.phase).toBe("execution");
    expect(seatIn(room, accused.seat).alive).toBe(false);
    expect(seen(g, (v) => v.day?.execution)).toEqual([JSON.stringify({ seat: accused.seat, mafia: role === "mafia" })]);
    expect(lastViews(g).map((v) => Object.hasOwn(v, "spectate")).join(" ")).toBe(only(g, accused, "true", "false"));
    await step(g);
    expect((await stored(g.code)).phase).toBe("night");
    expect(seen(g, (v) => v.players.map((p) => p.wasMafia ?? null))).toEqual([
      JSON.stringify(lastViewOf(g.socks[0]!).players.map((p) => (p.seat === accused.seat ? role === "mafia" : null))),
    ]);
  }, 90_000);

  it("마지막 마피아를 처형하면 처형 단계를 다 보여 준 뒤 시민 승리로 끝난다", async () => {
    const g = await pickRoom();
    await executeSeat(g.code, g.actors, withRole(g, "mafia")[0]!.seat);
    expect((await stored(g.code)).phase).toBe("execution");
    await step(g);
    const ended = await stored(g.code);
    expect(`${ended.phase}/${ended.winner}`).toBe("ended/citizenWin");
  }, 60_000);

  it("둘째 날 토론이 시작되면 전날의 동의·지목·표·처형 기록이 남지 않는다", async () => {
    const g = await pickRoom(5);
    const accused = withRole(g, "mafia")[0]!;
    await executeSeat(g.code, g.actors, accused.seat);
    for (let i = 0; i < 8 && (await stored(g.code)).phase !== "discussion"; i += 1) await step(g);
    const day2 = await stored(g.code);
    expect(`${day2.phase}/${day2.day}`).toBe("discussion/2");
    for (const key of ["pointing", "verdict", "execution", "phaseSkipVotes"]) expect(Object.hasOwn(day2, key), key).toBe(false);
    expect(day2.players.some((p) => ["endVote", "nominate", "verdictVote"].some((key) => Object.hasOwn(p, key)))).toBe(false);
  }, 90_000);
});

// ---- 사람이 빠질 때·늦은 도착 ----

describe("끊김과 재접속 (결정 0130-9·10·11)", () => {
  /** 다시 붙은 소켓의 첫 view. */
  const comeBack = async (g: Game, who: Actor): Promise<{ sock: TestSocket; view: RoomView }> => {
    const sock = await connect(g.code);
    const view = (await hello(sock, who.token)).view;
    await settle(sock, mark(sock));
    return { sock, view };
  };

  it("고르기 중에 끊겨도 마감과 선택은 그대로이고, 돌아오면 같은 마감에 이어서 바꿀 수 있다", async () => {
    const g = await pickRoom();
    const [a, b, c] = [g.actors[1]!, g.actors[2]!, g.actors[3]!];
    await castAll(g, () => pointAs(b.sock, a.seat));
    const before = await stored(g.code);
    await dropSocket(g.code, b);
    const after = await stored(g.code);
    expect(after.phaseEndsAt).toBe(before.phaseEndsAt);
    const { sock, view } = await comeBack(g, b);
    expect([view.phase, view.phaseEndsAt, view.me.point, JSON.stringify(view.day?.picked)]).toEqual(["nomination", before.phaseEndsAt, a.seat, '{"count":1,"total":4}']);
    expect(Object.hasOwn(view.day!, "points")).toBe(false);
    pointAs(sock, c.seat);
    await settle(sock, mark(sock));
    expect(lastViewOf(sock).me.point).toBe(c.seat);
  }, 40_000);

  it("던지기 중에 끊겼다 돌아온 사람은 같은 마감과 자기 표를 받는다", async () => {
    const { g, others } = await castRoom();
    const a = others[1]!;
    await castAll(g, () => verdictAs(a.sock, true));
    const before = await stored(g.code);
    await dropSocket(g.code, a);
    const { view } = await comeBack(g, a);
    expect([view.phase, view.phaseEndsAt, view.me.verdictVote, JSON.stringify(view.day?.voted)]).toEqual(["verdict", before.phaseEndsAt, true, JSON.stringify([a.seat])]);
    expect(Object.hasOwn(view.day!, "verdictCount")).toBe(false);
  }, 60_000);

  it("변론하던 사람이 끊겼다 돌아오면 남은 시간에 이어서 말한다", async () => {
    const { g, accused, others } = await defenseRoom();
    const before = await stored(g.code);
    await dropSocket(g.code, accused);
    const { sock, view } = await comeBack(g, accused);
    expect([view.phase, view.phaseEndsAt, view.day?.candidate]).toEqual(["defense", before.phaseEndsAt, accused.seat]);
    const from = mark(others[0]!.sock);
    send(sock, chatMsg(sock, "다시 왔어요"));
    await settle(sock, mark(sock));
    expect(chatsOf(await settle(others[0]!.sock, from)).map((c) => c.text)).toEqual(["다시 왔어요"]);
  }, 60_000);

  it("마감이 30초 밀린 방은 알람 한 번에 따라잡는다: 지목·변론·던지기를 지나 모두 같은 마감의 결과 공개를 본다", async () => {
    const g = await pickRoom();
    const accused = withRole(g, "citizen")[0]!;
    const picks = everyoneAt(g.actors, accused.seat);
    await editRoom(g.code, (room) => mapPlayers(room, (p) => ({ ...p, nominate: picks[p.seat as number] })));
    const t0 = await dueAgo(g.code, 30_000);
    await settleAll(g);
    const room = await stored(g.code);
    expect(room.phase).toBe("verdict");
    expect(room.phaseEndsAt).toBe(t0 + POINT_REVEAL_MS + DEFENSE_MS + VERDICT_CAST_MS + VERDICT_SPARED_MS);
    expect(await alarmOf(g.code)).toBe(room.phaseEndsAt);
    expect(seen(g, (v) => [v.phase, v.phaseEndsAt, v.day?.candidate, v.day?.verdictCount])).toEqual([
      JSON.stringify(["verdict", room.phaseEndsAt, accused.seat, { yes: 0, no: 3, passed: false }]),
    ]);
  }, 40_000);

  it("마감 뒤 알람보다 먼저 도착한 지목은 세지 않는다: 모두 공개를 받고 보낸 소켓만 WRONG_PHASE 를 받는다", async () => {
    const g = await pickRoom();
    const [a, b, late] = [g.actors[0]!, g.actors[1]!, g.actors[2]!];
    await castAll(g, () => pointAs(a.sock, b.seat));
    await editRoom(g.code, (room) => ({ ...room, phaseEndsAt: Date.now() - 1 }));
    const frames = await castAll(g, () => pointAs(late.sock, a.seat));
    expect(frames.map((f) => f.flatMap((m) => (m.t === "error" ? [m.code] : [])).join(",")).join("|")).toBe(g.actors.map((x) => (x === late ? "WRONG_PHASE" : "")).join("|"));
    expect(seen(g, (v) => v.day?.points)).toEqual([JSON.stringify([{ seat: a.seat, target: b.seat }])]);
  }, 40_000);

  it("30초 넘게 끊긴 사람은 기다리지 않는다: 나머지가 다 고르면 일찍 넘어간다", async () => {
    const g = await pickRoom();
    const [s0, s1, s2, gone] = g.actors as [Actor, Actor, Actor, Actor];
    await dropSocket(g.code, gone);
    await goneFor(g.code, gone, AWAY_MS + 100);
    for (const [who, target] of [[s0, s1], [s1, s0], [s2, s0]] as const) {
      pointAs(who.sock, target.seat);
      await settle(who.sock, mark(who.sock));
    }
    const room = await stored(g.code);
    expect(seatIn(room, gone.seat).away).toBe(true);
    expect(seatIn(room, gone.seat).alive).not.toBe(false);
    expect(lastViewOf(s0.sock).day?.picked).toEqual({ count: 3, total: 3 });
    expect(room.phaseEndsAt <= Date.now() + POINT_COUNTDOWN_MS).toBe(true);
    const { view } = await comeBack(g, gone);
    expect(view.day?.picked).toEqual({ count: 3, total: 4 });
    expect(seatIn(await stored(g.code), gone.seat).away).toBeUndefined();
  }, 40_000);

  it.each(["defense", "verdict"] as const)("%s 에서 지목당한 사람이 스스로 나가면 처형 없이 밤이고 정체는 아무도 받지 않는다", async (phase) => {
    const { g, accused, others } = phase === "defense" ? await defenseRoom() : await castRoom();
    const marks = others.map((a) => mark(a.sock));
    send(accused.sock, { t: "leave" });
    await until("밤", async () => (await stored(g.code)).phase === "night");
    const room = await stored(g.code);
    expect([seatIn(room, accused.seat).alive, seatIn(room, accused.seat).gone]).toEqual([false, true]);
    expect(room.verdict).toBeUndefined();
    expect(room.execution).toBeUndefined();
    for (const [i, a] of others.entries()) {
      const views = viewsOf(await settle(a.sock, marks[i]!));
      expect(views.at(-1)?.phase).toBe("night");
      expect(views.some((v) => v.phase === "execution" || v.day?.execution !== undefined)).toBe(false);
      expect(views.at(-1)!.players.some((p) => p.wasMafia !== undefined)).toBe(false);
    }
  }, 60_000);

  it("변론하던 사람이 2분 끊기면 탈락하고 처형 없이 밤이다. 연결된 사람이 하나도 없으면 아무도 탈락시키지 않는다", async () => {
    const { g, accused, others } = await defenseRoom();
    await dropSocket(g.code, accused);
    await goneFor(g.code, accused, DROP_MS + 100);
    // 도착한 메시지가 밀린 정리를 일으킨다(알람과 같은 경로).
    send(others[0]!.sock, chatMsg(others[0]!.sock, "어디 갔지"));
    await settle(others[0]!.sock, mark(others[0]!.sock));
    const room = await stored(g.code);
    expect([room.phase, seatIn(room, accused.seat).alive]).toEqual(["night", false]);

    const empty = await pickRoom();
    for (const a of empty.actors) await dropSocket(empty.code, a);
    await editRoom(empty.code, (r) => mapPlayers(r, (p) => ({ ...p, disconnectedAt: Date.now() - DROP_MS - 100 })));
    await runDurableObjectAlarm(env.ROOM.getByName(empty.code));
    expect((await stored(empty.code)).players.every((p) => p.alive !== false && p.gone !== true)).toBe(true);
  }, 90_000);
});

// ---- 토론 끝내기 (DAY-03) ----

describe("토론 끝내기 (DAY-03, 결정 0060-2)", () => {
  it("누르면 네 소켓 모두의 day.endCount 가 1 이고 me.endDiscussion 은 누른 사람에게만 있다; 취소하면 0 이고 키가 사라진다", async () => {
    const g = await startedGame("discussion", 3);
    await openDiscussionSkip(g.code);
    const a = g.actors[1]!;
    const on = await castAll(g, () => endAs(a!.sock, true));
    expect(lines(on)).toBe("[state:discussion] [state:discussion] [state:discussion] [state:discussion]");
    expect(on.map((f) => String(viewsOf(f)[0]?.day?.endCount)).join(" ")).toBe("1 1 1 1");
    expect(on.map((f) => String(viewsOf(f)[0]?.me.endDiscussion)).join(" ")).toBe("undefined true undefined undefined");
    expect(on.map((f) => Object.hasOwn(viewsOf(f)[0]?.me ?? {}, "endDiscussion")).join(" ")).toBe("false true false false");
    const off = await castAll(g, () => endAs(a!.sock, false));
    expect(off.map((f) => String(viewsOf(f)[0]?.day?.endCount)).join(" ")).toBe("0 0 0 0");
    expect(off.map((f) => Object.hasOwn(viewsOf(f)[0]?.me ?? {}, "endDiscussion")).join(" ")).toBe("false false false false");
  });

  it("같은 값을 다시 누르면 프레임이 없다", async () => {
    const g = await startedGame("discussion", 3);
    await openDiscussionSkip(g.code);
    const a = g.actors[1]!;
    await castAll(g, () => endAs(a!.sock, true));
    expect(lines(await castAll(g, () => endAs(a!.sock, true)))).toBe("[] [] [] []");
  });

  it("전원(산 4 중 4)에 닿는 순간 마감을 지금으로 당겨 다음 단계로 넘기고 새 마감은 now + 다음 단계 길이이며 알람이 따라 옮겨진다", async () => {
    const g = await startedGame("discussion", 3);
    await openDiscussionSkip(g.code);
    const [a, b, c, d] = g.actors;
    await castAll(g, () => endAs(a!.sock, true));
    const two = await castAll(g, () => endAs(b!.sock, true));
    expect(two.map((f) => String(viewsOf(f)[0]?.day?.endCount)).join(" ")).toBe("2 2 2 2");
    const three = await castAll(g, () => endAs(c!.sock, true));
    expect(three.map((f) => viewsOf(f)[0]?.phaseSkip?.count)).toEqual([3, 3, 3, 3]);
    expect((await storedRoom(g.code)).phase).toBe("discussion");
    const nextId = PHASE_DEFS.discussion.next!;
    const next = PHASE_DEFS[nextId];
    const before = Date.now();
    const fourth = await castAll(g, () => endAs(d!.sock, true));
    const after = Date.now();
    expect(fourth.map((f) => viewsOf(f).at(-1)?.phase).join(" ")).toBe(Array(4).fill(nextId).join(" "));
    const stored = await storedRoom(g.code);
    expect(stored.phase).toBe(nextId);
    const dur = next.durationMs!;
    expect(stored.phaseEndsAt! >= before + dur - 50 && stored.phaseEndsAt! <= after + dur + 50).toBe(true);
    expect(await alarmOf(g.code)).toBe(stored.phaseEndsAt);
  });

  it("유령의 토론 끝내기는 BAD_MESSAGE 이다", async () => {
    const g = await startedGame("discussion", 3);
    await openDiscussionSkip(g.code);
    const ghost = g.actors[3]!;
    await killSeats(g, [ghost.seat]);
    expect(lines(await castAll(g, () => endAs(ghost.sock, true)))).toBe("[] [] [] [error:BAD_MESSAGE,state:discussion]");
  });
});

// ---- 재즈 바 의자 ----

describe("재즈 바 지목과 변론의 고정 좌석", () => {
  it("지목을 시작해도 착석 구간과 저장 좌석이 그대로다", async () => {
    const g = await startedGame("discussion", 4);
    await flushWorld(g.code);
    const before = await segEndsBySeat(g.code, 1);
    const marks = g.socks.map(mark);
    await advanceTo(g.code, g.socks, "nomination");
    await settleAll(g);
    expect(g.socks.every((sock, i) => worldFramesOf(sock, marks[i]!).length === 0)).toBe(true);
    const layout = await layOf(g.code);
    expect(layout.key).toBe("1:bar-table");
    expect(layout.lastMoveAtCount).toBe(0);
    expect(await segEndsBySeat(g.code, 1)).toBe(before);
  }, 40_000);

  it("변론·생사 투표·처형을 지나도 아무도 자리를 옮기지 않는다", async () => {
    const g = await pickRoom(4);
    await flushWorld(g.code);
    const before = await segEndsBySeat(g.code, 1);
    const marks = g.socks.map(mark);
    const accused = withRole(g, "citizen")[0]!;
    await executeSeat(g.code, g.actors, accused.seat);
    await settleAll(g);
    expect((await stored(g.code)).phase).toBe("execution");
    // 처형된 사람만 구경용 전체 자리(snap)를 한 번 받는다.
    expect(g.actors.map((a, i) => worldFramesOf(a.sock, marks[i]!).map((f) => f.k).join(",")).join("|")).toBe(g.actors.map((a) => (a === accused ? "snap" : "")).join("|"));
    expect(await segEndsBySeat(g.code, 1)).toBe(before);
    expect((await layOf(g.code)).key).toBe("1:bar-table");
  }, 60_000);
});

// 08-22: 배포 순간 옛 처형 여부 투표·후보 선택·후보 공개 단계에 있던 방(결정 0060-12, T-08-52). 깨어날 때 정규화가 토론으로 옮기고 알람을 새 마감으로 건다.
describe("옛 투표 단계로 저장된 방 (08-22, DAY-07)", () => {
  it.each(["execVote", "candidateVote", "candidateVoteReveal"])("%s 로 저장된 방에 다시 접속하면 view 단계는 discussion 이고 알람은 새 마감으로 걸린다", async (oldPhase) => {
    const g = await startedGame("discussion", 3);
    const host = g.actors[0]!;
    await editRoom(g.code, (room) =>
      mapPlayers(
        {
          ...room,
          phase: oldPhase,
          phaseEndsAt: Date.now() + 5_000,
          day: 2,
          verdict: { passed: true, candidate: 1 },
          execution: { seat: 1, phrase: 2 },
          lastExecPhrase: 2,
        },
        (p) => ({ ...p, execVote: true, candidateVote: 1, nominate: 1, verdictVote: true, endVote: true }),
      ),
    );
    const before = Date.now();
    const sock = await connect(g.code);
    const view = (await hello(sock, host.token)).view;
    const after = Date.now();
    expect(`${view.phase}:${view.day?.n}`).toBe("discussion:2");
    expect(view.phaseEndsAt! >= before + DISCUSSION_MS - 50 && view.phaseEndsAt! <= after + DISCUSSION_MS + 50).toBe(true);
    const alarm = await alarmOf(g.code);
    expect(alarm !== null && Math.abs(alarm - view.phaseEndsAt!) < 2_000).toBe(true);
    const stored = (await storedRoom(g.code)) as unknown as Record<string, unknown> & { players: Array<Record<string, unknown>> };
    expect(stored.phase).toBe("discussion");
    for (const key of ["verdict", "execution", "lastExecPhrase"]) expect(Object.hasOwn(stored, key)).toBe(false);
    for (const p of stored.players) for (const key of ["execVote", "candidateVote", "nominate", "verdictVote", "endVote"]) expect(Object.hasOwn(p, key)).toBe(false);
  });
});
