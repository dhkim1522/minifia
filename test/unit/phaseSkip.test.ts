import { describe, expect, it } from "vitest";
import { phaseSkipOpensAt, votePhaseSkip } from "../../shared/game/phaseSkip";
import { PHASE_DEFS } from "../../shared/game/phases";
import { createRoomState, type RoomState } from "../../shared/game/room";
import { buildView } from "../../shared/game/view";

const START = 20_000;
const OPEN = START + 3_000;

function room(phase: RoomState["phase"], extra: Partial<RoomState> = {}): RoomState {
  const created = createRoomState({ code: "1234", hostId: "p0", hostToken: "secret", hostNickname: "방장", now: 0 });
  if (!created.ok) throw new Error(created.error);
  return {
    ...created.state,
    day: 1,
    phase,
    phaseEndsAt: START + (PHASE_DEFS[phase].durationMs ?? 0),
    players: [
      { ...created.state.players[0]!, id: "p0", connected: true },
      { ...created.state.players[0]!, id: "p1", seat: 1, connected: true },
      { ...created.state.players[0]!, id: "p2", seat: 2, connected: false },
      { ...created.state.players[0]!, id: "p3", seat: 3, connected: true, alive: false },
      { ...created.state.players[0]!, id: "p4", seat: 4, isBot: true },
    ],
    ...extra,
  };
}

describe("서버 단계 건너뛰기", () => {
  it("3초가 지난 창에서 산 사람만 동의하고 취소하며, 끊긴 사람도 분모에 포함한다", () => {
    const state = room("night", { phaseStartsAt: START });
    expect(phaseSkipOpensAt(state)).toBe(OPEN);
    expect(votePhaseSkip(state, "p0", OPEN, true, OPEN - 1)).toEqual({ ok: false, error: "WRONG_PHASE" });
    for (const actor of ["p3", "p4", "outsider"]) {
      expect(votePhaseSkip(state, actor, OPEN, true, OPEN)).toEqual({ ok: false, error: "BAD_MESSAGE" });
    }

    const one = votePhaseSkip(state, "p0", OPEN, true, OPEN);
    if (!one.ok) throw new Error(one.error);
    expect(one.unanimous).toBe(false);
    expect(votePhaseSkip(one.state, "p0", OPEN, true, OPEN)).toEqual({ ...one, unanimous: false });
    const canceled = votePhaseSkip(one.state, "p0", OPEN, false, OPEN);
    if (!canceled.ok) throw new Error(canceled.error);
    expect(canceled.state.phaseSkipVotes).toEqual([]);
    expect(state.phaseSkipVotes).toBeUndefined();

    const two = votePhaseSkip(one.state, "p1", OPEN, true, OPEN);
    if (!two.ok) throw new Error(two.error);
    expect(two.unanimous).toBe(false);
    for (const actor of ["p0", "p1", "p2", "p3"]) {
      const view = buildView(two.state, actor, OPEN);
      expect(view.phaseSkip).toEqual({ opensAt: OPEN, count: 2, total: 3, canVote: actor !== "p3" });
      expect(view.me.phaseSkip).toBe(["p0", "p1"].includes(actor) ? true : undefined);
      expect(JSON.stringify(view)).not.toContain("phaseSkipVotes");
    }
    const all = votePhaseSkip(two.state, "p2", OPEN, true, OPEN);
    if (!all.ok) throw new Error(all.error);
    expect(all.unanimous).toBe(true);
    expect(votePhaseSkip(two.state, "p2", OPEN, true, state.phaseEndsAt!)).toEqual({ ok: false, error: "WRONG_PHASE" });
  });

  it("봇만 살아남으면 지켜보는 탈락자가 넘긴다. 밤은 넘기지 못한다(결정 0144)", () => {
    const base = room("discussion", { phaseStartsAt: START });
    const players = base.players.map((p) => p.isBot ? p : { ...p, alive: false, ...(p.id === "p2" ? { left: true as const } : {}) });
    const state = { ...base, players };
    expect(buildView(state, "p0", OPEN).phaseSkip).toEqual({ opensAt: OPEN, count: 0, total: 3, canVote: true });
    const night = { ...room("night", { phaseStartsAt: START }), players };
    expect(buildView(night, "p0", OPEN).phaseSkip).toBeUndefined();
    expect(votePhaseSkip(night, "p0", OPEN, true, OPEN)).toEqual({ ok: false, error: "BAD_MESSAGE" });
    // 산 사람이 잠시 자리를 비운 것이면 탈락자가 대신하지 않는다
    const away = { ...base, players: players.map((p) => p.id === "p1" ? { ...p, alive: true, away: true as const } : p) };
    expect(votePhaseSkip(away, "p0", OPEN, true, OPEN)).toEqual({ ok: false, error: "BAD_MESSAGE" });
  });

  it("짧고 마감이 이어지는 지목·생사 투표는 건너뛰지 못한다 — 전원이 고르면 스스로 일찍 끝난다", () => {
    expect(phaseSkipOpensAt(room("nomination", { pointing: { step: "pick" } }))).toBeUndefined();
    expect(phaseSkipOpensAt(room("nomination", { pointing: { step: "reveal", lines: [] } }))).toBeUndefined();
    expect(phaseSkipOpensAt(room("verdict", { verdict: { passed: false, candidate: 1 } }))).toBeUndefined();
    expect(phaseSkipOpensAt(room("defense", { verdict: { passed: false, candidate: 1 } }))).toBe(START + 3_000);
  });

  it("처형과 아침 결과의 읽는 시간, 짧은 정답·일반 낮 발표를 보호한다", () => {
    expect(phaseSkipOpensAt(room("execution"))).toBe(START + 6_000); // 정체 공개(4.0초) 뒤 2초
    expect(phaseSkipOpensAt(room("morning"))).toBeUndefined();
    const morning = room("morning", { phaseStartsAt: START, phaseEndsAt: START + 9_000, morning: { eliminated: 1 } });
    morning.players[1] = { ...morning.players[1]!, will: "남겨 둔 말" };
    expect(phaseSkipOpensAt(morning)).toBe(START + 8_100);
    expect(phaseSkipOpensAt(room("dayAnnounce"))).toBeUndefined();
    expect(phaseSkipOpensAt(room("answerReveal"))).toBeUndefined();
  });
});
