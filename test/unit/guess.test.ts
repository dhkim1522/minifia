// 결정 0131: 밤 의심(산 시민)과 탈락자 예측. 고른 값은 판이 끝나기 전 본인 말고 누구에게도 가지 않는다.
import { describe, expect, it } from "vitest";
import { guessKindOf, placeGuess } from "../../shared/game/guess";
import { attachConnection, createRoomState, joinRoom, startGame } from "../../shared/game/room";
import type { Player, RoomState } from "../../shared/game/room";
import { tick } from "../../shared/game/tick";
import { buildView } from "../../shared/game/view";
import type { PhaseId } from "../../shared/protocol";
import { seededRandInt } from "../helpers/seededRandom";

const rand = seededRandInt(7);

function until(from: RoomState, phase: PhaseId): RoomState {
  let state = from;
  for (let i = 0; i < 80 && state.phase !== phase; i += 1) state = tick(state, state.phaseEndsAt as number, rand);
  if (state.phase !== phase) throw new Error(`no ${phase}`);
  return state;
}

function gameAt(phase: PhaseId, n = 7): RoomState {
  const id = (i: number) => `player-id-000${i}-aaaa`;
  const made = createRoomState({ code: "000420", hostId: id(0), hostToken: "token-secret-0000-aaaa-0123456789", hostNickname: "이름0", now: 0 });
  if (!made.ok) throw new Error("create");
  let state = attachConnection(made.state, id(0), "conn-0");
  for (let i = 1; i < n; i += 1) {
    const joined = joinRoom(state, { playerId: id(i), token: `token-secret-000${i}-aaaa-0123456789`, nickname: `이름${i}` });
    if (!joined.ok) throw new Error(joined.error);
    state = attachConnection(joined.state, id(i), `conn-${i}`);
  }
  const started = startGame(state, id(0), 10_000, rand);
  if (!started.ok) throw new Error(started.error);
  return until(started.state, phase);
}

const roleOf = (s: RoomState, role: Player["role"]) => s.players.filter((p) => p.role === role);
const kill = (s: RoomState, id: string): RoomState => ({ ...s, players: s.players.map((p) => (p.id === id ? { ...p, alive: false } : p)) });
function place(s: RoomState, actor: Player, target: Player): RoomState {
  const result = placeGuess(s, actor.id, target.seat);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

describe("누가 언제 고르나", () => {
  it("밤에는 산 시민만 고르고, 마피아·경찰·의사·탈락자는 거부한다", () => {
    const s = gameAt("night");
    expect(new Set(s.players.map((p) => `${p.role}:${guessKindOf(s, p) ?? "-"}`))).toEqual(new Set(["citizen:suspect", "mafia:-", "police:-", "doctor:-"]));
    const citizen = roleOf(s, "citizen")[0]!;
    expect(placeGuess(kill(s, citizen.id), citizen.id, roleOf(s, "mafia")[0]!.seat)).toEqual({ ok: false, error: "WRONG_PHASE" });
  });

  it("탈락자는 토론과 지목 고르기에서만 예측하고, 공개된 뒤에는 바꿀 수 없다", () => {
    const base = gameAt("discussion");
    const ghost = base.players[1]!;
    const s = kill(base, ghost.id);
    expect(guessKindOf(s, s.players[1]!)).toBe("next");
    expect(guessKindOf(s, s.players[0]!)).toBeUndefined();
    const picking = until(s, "nomination");
    expect(guessKindOf(picking, picking.players[1]!)).toBe("next");
    const revealed = tick(picking, picking.phaseEndsAt as number, rand);
    expect(guessKindOf(revealed, revealed.players[1]!)).toBeUndefined();
  });

  it("자신·탈락자·없는 좌석은 고를 수 없고, 다시 고르면 덮어쓰며, 시민의 밤 행동이 끝난 것으로 센다", () => {
    const s = gameAt("night");
    const [me, other] = roleOf(s, "citizen") as [Player, Player];
    const mafia = roleOf(s, "mafia")[0]!;
    const dead = kill(s, other.id);
    for (const [state, seat] of [[s, me.seat], [dead, other.seat], [s, 7]] as const) expect(placeGuess(state, me.id, seat).ok).toBe(false);
    const twice = place(place(s, me, other), me, mafia);
    expect(twice.guesses).toEqual([{ n: twice.day, kind: "suspect", from: me.seat, to: mafia.seat }]);
    expect(twice.players.find((p) => p.id === me.id)?.nightDone).toBe(true);
  });
});

describe("누설 없음", () => {
  it("판이 끝나기 전 남의 의심·예측은 어떤 view 도 바꾸지 않고, 본인에게도 의심 적중은 알리지 않는다", () => {
    const s = gameAt("night");
    const me = roleOf(s, "citizen")[0]!;
    const after = place(s, me, roleOf(s, "mafia")[0]!);
    for (const p of s.players) {
      const [a, b] = [buildView(s, p.id, 0), buildView(after, p.id, 0)];
      if (p.id === me.id) expect(b.me.guessTally).toBeUndefined();
      else expect(b).toEqual(a);
    }
    const morning = until(after, "morning");
    for (const p of morning.players) expect(JSON.stringify(buildView(morning, p.id, 0))).not.toMatch(/"guess/);
  });
});

describe("적중 수", () => {
  const vote = (n: number, candidate: number, passed: boolean) =>
    ({ n, cand: { candidate, tally: [], abstain: 0 }, exec: { yes: 3, no: 0, passed } }) as unknown as NonNullable<RoomState["voteLog"]>[number];

  it("예측은 처형이 정해진 뒤부터, 누군가 쫓겨난 날만 센다", () => {
    const base = gameAt("discussion");
    const [, ghost, a, b] = base.players as [Player, Player, Player, Player];
    const row = (n: number, to: number) => ({ n, kind: "next" as const, from: ghost.seat, to });
    const s: RoomState = { ...kill(base, ghost.id), day: 3, guesses: [row(1, a.seat), row(2, a.seat), row(3, b.seat)], voteLog: [vote(1, a.seat, true), vote(2, a.seat, false), vote(3, b.seat, true)] };
    const tally = (phase: PhaseId) => buildView({ ...s, phase }, ghost.id, 0).me.guessTally;
    expect(tally("verdict")).toEqual({ next: { hits: 1, of: 1 } });
    expect(tally("execution")).toEqual({ next: { hits: 2, of: 2 } });
    expect(buildView({ ...s, phase: "execution" }, a.id, 0).me.guessTally).toBeUndefined();
  });

  it("의심 적중은 끝난 뒤 본인에게만 센다", () => {
    const s = gameAt("night");
    const [me, other] = roleOf(s, "citizen") as [Player, Player];
    const done: RoomState = { ...place(s, me, roleOf(s, "mafia")[0]!), phase: "ended", winner: "citizenWin", phaseEndsAt: null };
    expect(buildView(done, me.id, 0).me.guessTally).toEqual({ suspect: { hits: 1, of: 1 } });
    expect(buildView(done, other.id, 0).me.guessTally).toBeUndefined();
  });
});
