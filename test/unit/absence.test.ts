// 자리 비움·이탈(결정 0130, 1단계): 30초 뒤 기다리지 않고, 2분 뒤 탈락하며, 스스로 나가도 판은 이어진다.
import { describe, expect, it } from "vitest";
import { applyAbsence, leaveGame } from "../../shared/game/absence";
import { AWAY_MS, DROP_MS } from "../../shared/game/continuity";
import { confirmedTarget } from "../../shared/game/night";
import { ROOM_TTL_MS } from "../../shared/game/room";
import type { Player, RoomState } from "../../shared/game/room";
import type { PhaseId, RoleId } from "../../shared/protocol";

const T0 = 1_000_000;
const rand = () => 0;

const player = (i: number, role: RoleId, over: Partial<Player> = {}): Player => ({
  id: `p${i}`,
  token: `token-p${i}-0123456789`,
  seat: i,
  nickname: `이름${i}`,
  nicknameKey: `이름${i}`,
  joinSeq: i,
  connected: true,
  connId: `c${i}`,
  role,
  alive: true,
  ...over,
});
const off = (at = T0): Partial<Player> => ({ connected: false, connId: null, disconnectedAt: at });

/** 5인 판: p0 방장 시민, p1 마피아, p2 경찰, p3 의사, p4 시민. */
function game(phase: PhaseId, over: Record<number, Partial<Player>> = {}, state: Partial<RoomState> = {}): RoomState {
  const roles: RoleId[] = ["citizen", "mafia", "police", "doctor", "citizen"];
  return {
    code: "000420",
    createdAt: 0,
    expiresAt: T0 + ROOM_TTL_MS,
    phase,
    phaseEndsAt: T0 + 600_000,
    hostId: "p0",
    nextJoinSeq: 5,
    day: 2,
    startedAt: 0,
    gameId: "g",
    players: roles.map((r, i) => player(i, r, over[i])),
    ...state,
  } as RoomState;
}
const at = (s: RoomState, i: number): Player => s.players.find((p) => p.id === `p${i}`)!;

describe("자리 비움 — 30초", () => {
  it("29초까지는 아무것도 바뀌지 않는다(같은 객체)", () => {
    const s = game("discussion", { 4: off() });
    expect(applyAbsence(s, T0 + AWAY_MS - 1000, rand)).toBe(s);
  });

  it("30초가 되면 자리 비움이 되고 살아 있는 채로 남는다", () => {
    const next = applyAbsence(game("discussion", { 4: off() }), T0 + AWAY_MS, rand);
    expect(at(next, 4)).toMatchObject({ away: true, alive: true });
    expect(applyAbsence(next, T0 + AWAY_MS + 1, rand)).toBe(next);
  });

  it("봇·연결된 사람·대기실·결과 화면은 대상이 아니다", () => {
    for (const s of [
      game("discussion", { 4: { ...off(), isBot: true } }),
      game("discussion"),
      game("lobby", { 4: off() }),
      game("ended", { 4: off() }),
    ]) expect(applyAbsence(s, T0 + DROP_MS * 2, rand)).toBe(s);
  });

  it("연결된 사람이 하나도 없으면 아무도 건드리지 않는다", () => {
    const all = Object.fromEntries([0, 1, 2, 3, 4].map((i) => [i, off()]));
    const s = game("discussion", all);
    expect(applyAbsence(s, T0 + DROP_MS, rand)).toBe(s);
  });

  it("밤: 자리를 비운 마피아는 합의에서 빠진다", () => {
    const two = game("night", { 1: { nightPick: 4 }, 2: { role: "mafia", ...off() } });
    expect(confirmedTarget(two)).toBeUndefined();
    expect(confirmedTarget(applyAbsence(two, T0 + AWAY_MS, rand))).toBe(4);
  });

  it("밤: 남은 사람이 모두 끝냈으면 자리를 비운 사람을 기다리지 않고 마감을 당긴다", () => {
    const s = game("night", { 0: { nightDone: true }, 1: { nightPick: 4 }, 2: { nightPick: 1 }, 3: off(), 4: { nightDone: true } });
    const next = applyAbsence(s, T0 + AWAY_MS, rand);
    expect(next.phaseEndsAt!).toBeLessThan(s.phaseEndsAt!);
  });
});

describe("이탈 탈락 — 2분", () => {
  it("2분이 되면 탈락하고 이번 선택은 지워지며 판은 이어진다", () => {
    const next = applyAbsence(game("discussion", { 4: { ...off(), nominate: 1, away: true } }), T0 + DROP_MS, rand);
    expect(at(next, 4)).toMatchObject({ alive: false, gone: true });
    expect(at(next, 4).nominate).toBeUndefined();
    expect(at(next, 4).away).toBeUndefined();
    expect(next.phase).toBe("discussion");
  });

  it("마지막 마피아가 빠지면 시민 승리로 끝난다", () => {
    const next = applyAbsence(game("discussion", { 1: off() }), T0 + DROP_MS, rand);
    expect(next).toMatchObject({ phase: "ended", winner: "citizenWin" });
  });

  it("시민이 빠져 마피아와 수가 같아지면 마피아 승리로 끝난다", () => {
    const next = applyAbsence(game("discussion", { 0: { alive: false }, 2: { alive: false }, 3: off() }), T0 + DROP_MS, rand);
    expect(next).toMatchObject({ phase: "ended", winner: "mafiaWin" });
  });

  it("발표 중인 처형·아침 단계는 끊지 않는다 — 승패는 그 단계가 끝날 때 난다", () => {
    for (const phase of ["execution", "morning"] as const) {
      const next = applyAbsence(game(phase, { 1: off() }), T0 + DROP_MS, rand);
      expect(next.phase, phase).toBe(phase);
      expect(at(next, 1).gone, phase).toBe(true);
    }
  });
});

describe("게임 중 나가기", () => {
  const phases: PhaseId[] = ["roleReveal", "dayAnnounce", "discussion", "nomination", "defense", "verdict", "execution", "night", "morning"];

  it("어느 단계에서 시민이 나가도 그 사람만 빠지고 방은 남는다", () => {
    for (const phase of phases) {
      const r = leaveGame(game(phase), "p4", T0, rand);
      if (!r.ok || r.state === null) throw new Error(phase);
      expect(at(r.state, 4), phase).toMatchObject({ alive: false, gone: true, left: true, connected: false });
      expect(r.state.players.filter((p) => p.alive).length, phase).toBe(4);
    }
  });

  it("방장이 나가면 연결된 다음 사람이 바로 방장이 된다", () => {
    const r = leaveGame(game("discussion", { 1: off() }), "p0", T0, rand);
    if (!r.ok || r.state === null) throw new Error("left");
    expect(r.state.hostId).toBe("p2");
  });

  it("이미 탈락한 사람이 나가면 탈락 이유는 그대로이고 떠난 표시가 붙지 않는다", () => {
    const r = leaveGame(game("discussion", { 4: { alive: false } }), "p4", T0, rand);
    if (!r.ok || r.state === null) throw new Error("left");
    expect(at(r.state, 4).left).toBe(true);
    expect(at(r.state, 4).gone).toBeUndefined();
  });

  it("사람이 아무도 남지 않으면(봇만) 방을 지우라고 알린다", () => {
    const bots = Object.fromEntries([1, 2, 3, 4].map((i) => [i, { isBot: true as const }]));
    expect(leaveGame(game("discussion", bots), "p0", T0, rand)).toEqual({ ok: true, state: null });
  });

  it("대기실·결과에서는 이 길을 쓰지 않는다", () => {
    expect(leaveGame(game("lobby"), "p4", T0, rand)).toEqual({ ok: false, error: "WRONG_PHASE" });
    expect(leaveGame(game("discussion"), "zz", T0, rand)).toEqual({ ok: false, error: "NOT_IN_ROOM" });
  });
});
