import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { DISCUSSION_MS, POINT_PICK_MS, ROLE_REVEAL_MS } from "../../shared/game/phases";
import type { CreateRoomResponse } from "../../shared/protocol";
import { alarmOf, connect, editRoom, hello, lastViewOf, mark, nextFrame, seat, send, settle, storedRoom, writeRoomEdit } from "./helpers";
import type { TestSocket } from "./helpers";

async function settleAll(sockets: TestSocket[]) {
  for (const sock of sockets) await settle(sock, mark(sock));
}

async function seatFour() {
  const room = await seat(3, 0, { testMode: true });
  return { ...room, sockets: [room.host, ...room.guests.map(({ sock }) => sock)] };
}

describe("일반 방의 역할 확인과 조기 진행", () => {
  it("옛 생성 키를 보낸 클라이언트도 일반 방을 만들며 옛 투표는 거부한다", async () => {
    const response = await exports.default.fetch("http://x/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ nickname: "방장", playtest: true }),
    });
    expect(response.status).toBe(201);
    const { code, token } = await response.json() as CreateRoomResponse;
    const host = await connect(code);
    const { view } = await hello(host, token);
    expect(view).not.toHaveProperty("playtest");
    expect(view.me).not.toHaveProperty("testMode");
    expect(await storedRoom(code)).not.toHaveProperty("playtest");
    send(host, { t: "firstBallot", target: null });
    await nextFrame(host, (frame) => frame.t === "error" && frame.code === "BAD_MESSAGE");
  });

  it("결과가 나오지 않은 옛 실험 표결로 저장된 방은 후보가 없으므로 동시 지목부터 다시 하고 마감을 다시 건다 (결정 0130-1)", async () => {
    const { code, host } = await seatFour();
    const before = mark(host);
    await editRoom(code, (state) => ({
      ...state,
      playtest: true,
      phase: "verdict",
      phaseEndsAt: Date.now() + 28_000,
      day: 1,
      players: (state.players as Array<Record<string, unknown>>).map((player, index) => ({
        ...player,
        role: index === 0 ? "mafia" : "citizen",
        ...(index === 0 ? { firstBallot: 1 } : {}),
      })),
    }));
    await settle(host, before);
    const view = lastViewOf(host);
    expect(view).toMatchObject({ phase: "nomination", phaseDurationMs: POINT_PICK_MS, day: { picked: { count: 0, total: 4 } } });
    expect(view).not.toHaveProperty("playtest");
    expect(view.day).not.toHaveProperty("firstBallot");
    const stored = await storedRoom(code);
    expect(stored).not.toHaveProperty("playtest");
    expect(stored.players[0]).not.toHaveProperty("firstBallot");
    expect(await alarmOf(code)).toBe(stored.phaseEndsAt);
  });

  it("동의 창이 닫혀 있거나 다른 차례에서 보낸 건너뛰기 입력은 거절한다", async () => {
    const { code, host, sockets } = await seatFour();
    const startsAt = Date.now();
    const opensAt = startsAt + 3_000;
    const phaseEndsAt = startsAt + DISCUSSION_MS;
    await writeRoomEdit(env.ROOM.getByName(code), (state) => ({ ...state, phase: "discussion", phaseStartsAt: startsAt, phaseEndsAt, day: 1 }));
    send(host, { t: "phaseSkip", opensAt, on: true });
    await nextFrame(host, (m) => m.t === "error" && m.code === "WRONG_PHASE");

    const openedAt = Date.now() - 100;
    await writeRoomEdit(env.ROOM.getByName(code), (state) => ({ ...state, phaseStartsAt: openedAt - 3_000 }));
    send(host, { t: "phaseSkip", opensAt, on: true });
    await nextFrame(host, (m) => m.t === "error" && m.code === "WRONG_PHASE");

    send(host, { t: "phaseSkip", opensAt: openedAt, on: true });
    await settleAll(sockets);
    for (const socket of sockets) {
      const view = lastViewOf(socket);
      expect(view.phaseSkip).toEqual({ count: 1, total: 4, canVote: true, opensAt: openedAt });
      expect(view.me.phaseSkip).toBe(socket === host ? true : undefined);
    }
    send(host, { t: "phaseSkip", opensAt: openedAt, on: false });
    await settleAll(sockets);
    expect(lastViewOf(host).phaseSkip?.count).toBe(0);
    expect(lastViewOf(host).me.phaseSkip).toBeUndefined();

    for (const socket of sockets) {
      send(socket, { t: "phaseSkip", opensAt: openedAt, on: true });
      await settle(socket, mark(socket));
    }
    expect(lastViewOf(host).phase).toBe("nomination");
    // 지목은 전원이 고르면 스스로 넘어가므로 건너뛰기 동의 창이 없다 — 지난 토론의 동의도 이어지지 않는다.
    expect(lastViewOf(host).phaseSkip).toBeUndefined();
    const stored = await storedRoom(code);
    expect(await alarmOf(code)).toBe(stored.phaseEndsAt);
  });

  it("일반 방에서도 전원이 역할을 확인하면 마감 전에 진행한다", async () => {
    const { code, host, sockets } = await seatFour();
    const phaseEndsAt = Date.now() + ROLE_REVEAL_MS;
    await writeRoomEdit(env.ROOM.getByName(code), (state) => ({
      ...state, phase: "roleReveal", phaseEndsAt, day: 1,
      players: (state.players as Array<Record<string, unknown>>).map((p) => ({ ...p, role: "citizen" })),
    }));
    for (const socket of sockets.slice(0, 3)) {
      send(socket, { t: "roleReady" });
      await settle(socket, mark(socket));
      expect(lastViewOf(socket).me.roleReady).toBe(true);
    }
    expect((await storedRoom(code)).phase).toBe("roleReveal");
    send(sockets[3]!, { t: "roleReady" });
    await settleAll(sockets);
    expect(lastViewOf(host).phase).toBe("dayAnnounce");
    expect(lastViewOf(host).phaseEndsAt).toBeLessThan(phaseEndsAt);
  });
});
