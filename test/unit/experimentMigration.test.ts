import { describe, expect, it } from "vitest";
import { phaseDurationOf } from "../../shared/game/discussion";
import { DEFENSE_MS, NIGHT_MS, PHASE_INTRO_MS, PHASE_INTRO_SWITCH, POINT_PICK_MS, ROLE_REVEAL_MS } from "../../shared/game/phases";
import { allRolesReady, confirmRole } from "../../shared/game/roleReadiness";
import { createRoomState, normalizeStoredRoom, type RoomState } from "../../shared/game/room";
import { castPoint } from "../../shared/game/nomination";
import { buildView } from "../../shared/game/view";

const NOW = 80_000;
const startedAt = () => NOW + (PHASE_INTRO_SWITCH.on ? PHASE_INTRO_MS : 0);

function room(phase: RoomState["phase"]): RoomState {
  const created = createRoomState({ code: "1234", hostId: "p0", hostToken: "secret", hostNickname: "방장", now: 0, testMode: true });
  if (!created.ok) throw new Error(created.error);
  const host = { ...created.state.players[0]!, role: "mafia" as const, connected: true };
  return {
    ...created.state,
    day: 1,
    phase,
    phaseEndsAt: NOW + 25_000,
    players: [host, { ...host, id: "p1", seat: 1, role: "citizen" }],
  };
}

describe("저장된 실험 방의 일반 규칙 전환", () => {
  it("대기실은 실험 표시만 제거하고 사람과 테스트 기능 설정을 이어받는다", () => {
    const lobby = { ...room("lobby"), phaseEndsAt: null };
    const old = { ...lobby, playtest: true };
    const normalized = normalizeStoredRoom(old, NOW);
    expect(normalized).toEqual(lobby);
    expect(normalizeStoredRoom(normalized, NOW + 1)).toBe(normalized);
  });

  it("역할을 이미 확인한 참가자는 그대로 두고 일반 단계 길이만 적용한다", () => {
    const old = {
      ...room("roleReveal"), playtest: true, phaseStartsAt: NOW - 500,
      players: room("roleReveal").players.map((player) => player.seat === 0 ? { ...player, roleReady: true as const } : player),
    };
    const normalized = normalizeStoredRoom(old, NOW);
    expect(normalized.phaseEndsAt).toBe(NOW - 500 + ROLE_REVEAL_MS);
    expect(buildView(normalized, "p0", NOW).me.roleReady).toBe(true);
    expect(allRolesReady(normalized)).toBe(false);
    const ready = confirmRole(normalized, "p1");
    expect(ready.ok && allRolesReady(ready.state)).toBe(true);
  });

  it("미공개 실험 표와 봇 계획을 버리고 모든 생존자가 지목부터 다시 고른다 — 후보 없는 표는 생사 투표가 될 수 없다", () => {
    const old = {
      ...room("verdict"), playtest: true, phaseSkipVotes: ["p0"],
      players: room("verdict").players.map((player) => ({ ...player, verdictVote: true, firstBallot: player.seat === 0 ? 1 : null })),
    };
    const normalized = normalizeStoredRoom({
      ...old,
      botPlan: { key: "verdict:105000", steps: [{ at: NOW + 10, botId: "bot", act: { t: "firstBallot", target: 1 } }] },
    } as unknown as RoomState, NOW);
    expect(normalized.phase).toBe("nomination");
    expect(normalized.phaseEndsAt).toBe(startedAt() + POINT_PICK_MS);
    expect(normalized.verdict).toBeUndefined();
    expect(normalized.players.every((p) => p.verdictVote === undefined)).toBe(true);
    expect(normalized.botPlan).toBeUndefined();
    expect(normalized.phaseSkipVotes).toBeUndefined();
    expect(normalized.players.every((p) => !Object.hasOwn(p, "firstBallot"))).toBe(true);
    expect(buildView(normalized, "p0", NOW).day?.picked).toEqual({ count: 0, total: 2 });
    expect(castPoint(normalized, "p0", 1).ok).toBe(true);
  });

  it.each([1, null])("공개된 후보 %s와 투표 기록으로 정상 다음 단계에서 이어 간다", (target) => {
    const voteLog = [{ n: 1, exec: { yes: 1, no: 0, passed: target !== null }, cand: target === null ? {} : { candidate: target } }];
    const old = { ...room("verdict"), playtest: true, voteLog, firstBallotOutcome: { result: { target } } };
    const normalized = normalizeStoredRoom(old, NOW);
    expect(normalized.phase).toBe(target === null ? "night" : "defense");
    expect(normalized.phaseEndsAt).toBe(startedAt() + (target === null ? NIGHT_MS : DEFENSE_MS));
    expect(normalized.verdict).toEqual(target === null ? undefined : { passed: false, candidate: target });
    expect(normalized.voteLog).toEqual(voteLog);
    expect(normalized).not.toHaveProperty("firstBallotOutcome");
    expect(normalizeStoredRoom(normalized, NOW + 1)).toBe(normalized);
  });

  it("공개된 무처형이 첫날 정답을 건너뛰지 않는다", () => {
    const old = {
      ...room("verdict"), playtest: true,
      keyword: { word: "호랑이", genre: "animal", hiddenCitizenSeats: [] },
      firstBallotOutcome: { result: { target: null } },
    };
    const normalized = normalizeStoredRoom(old, NOW);
    expect(normalized.phase).toBe("answerReveal");
    expect(normalized.phaseEndsAt).toBe(NOW + phaseDurationOf(normalized)!);
    expect(normalized.keyword).toEqual(old.keyword);
  });
});
