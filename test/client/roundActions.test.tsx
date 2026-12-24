import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RoomView } from "../../shared/protocol";
import { GamePhaseHeader } from "../../src/components/v2/GamePhaseHeader";
import { GamePanel } from "../../src/screens/GamePanel";
import { RoleReveal } from "../../src/screens/RoleReveal";

const NOW = 1_700_000_000_000;
const roles: NonNullable<RoomView["day"]>["roles"] = ["mafia", "police", "citizen", "citizen"];
const players = ["민준", "지호", "하린", "유나"].map((nickname, seat) => ({ seat, nickname, connected: true, isHost: seat === 0 }));
const binding = { messages: [], value: "", onChange: () => {}, onSend: () => {} };

function fixture(overrides: Partial<RoomView>): RoomView {
  return {
    code: "0042",
    phase: "discussion",
    phaseEndsAt: NOW + 150_000,
    phaseDurationMs: 150_000,
    serverNow: NOW,
    minPlayers: 4,
    maxPlayers: 8,
    players,
    me: { seat: 0, role: "citizen", isHost: true },
    day: { n: 1, roles },
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("공통 판 조작", () => {
  it("생사 투표 단계 스킵은 서버 시각이 되면 열리고 전원 동의 수를 표시한다", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const opensAt = NOW + 3500;
    const view = fixture({ phase: "verdict", phaseSkip: { opensAt, count: 0, total: 4, canVote: true } });
    const send = vi.fn();
    const node = (room: RoomView) => <GamePhaseHeader title="생사 투표" view={room} offset={500} extra={null} skipControls={{ send, canSend: true }} />;
    const { rerender } = render(node(view));
    expect(screen.queryByRole("button", { name: /스킵/ })).toBeNull();
    act(() => { vi.advanceTimersByTime(3000); });
    const vote = screen.getByRole("button", { name: "스킵, 4명 중 0명 동의" });
    fireEvent.click(vote);
    expect(send).toHaveBeenCalledWith({ t: "phaseSkip", opensAt, on: true });
    rerender(node({ ...view, phaseSkip: { ...view.phaseSkip!, count: 1 }, me: { ...view.me, phaseSkip: true } }));
    expect(screen.getByRole("button", { name: "스킵, 4명 중 1명 동의" })).toBe(vote);
    fireEvent.click(vote);
    expect(send).toHaveBeenLastCalledWith({ t: "phaseSkip", opensAt, on: false });
  });

  it("밤 시민에게 선택이 없고 경찰은 자기 카드를 볼 수 있지만 고를 수 없다", () => {
    const view = fixture({ phase: "night" });
    const send = vi.fn();
    const node = (room: RoomView) => <GamePanel view={room} send={send} binding={binding} canSend />;
    const { container, rerender } = render(node(view));
    expect(screen.queryByRole("group", { name: "행동 대상" })).toBeNull();
    const ready = screen.getByRole("button", { name: "준비 완료" });
    expect(ready.closest('[data-phase-event="night-action"]')).not.toBeNull();
    expect(container.querySelector("[data-world-panel] [data-night-done]")).toBeNull();
    fireEvent.click(ready);
    expect(send).toHaveBeenCalledWith({ t: "nightDone" });
    rerender(node({ ...view, me: { ...view.me, nightDone: true } }));
    expect(screen.getByRole("button", { name: "준비 완료" })).toHaveProperty("disabled", true);
    const police = { ...view, me: { ...view.me, role: "police" as const } };
    rerender(node(police));
    const self = screen.getByRole("button", { name: "민준 고르기, 나" });
    expect(self).toHaveProperty("disabled", true);
    fireEvent.click(self);
    expect(send).not.toHaveBeenCalledWith({ t: "pick", target: view.me.seat });
    expect(screen.getByRole("group", { name: "행동 대상" }).closest('[data-phase-event="night-action"]')).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "지호 고르기" }));
    expect(send).toHaveBeenCalledWith({ t: "pick", target: 1 });
  });

  it.each(["night", "verdict"] as const)("%s 단계의 유령에게 공통 고정 채팅을 표시한다", (phase) => {
    const view = fixture({ phase, players: players.map((player) => player.seat === 0 ? { ...player, alive: false } : player) });
    view.me.chat = "ghost";
    const { container } = render(<GamePanel view={view} send={vi.fn()} binding={{ ...binding, channel: "ghost" }} canSend />);
    expect(screen.getByRole("textbox", { name: "유령 채팅 입력" })).toBeTruthy();
    expect(container.querySelector("[data-room-chat] [data-chat-log].is-fixed")).not.toBeNull();
    expect(container.querySelector("[data-chat-open]")).toBeNull();
  });
});

it("일반방에서는 카드를 펼친 뒤 역할 확인을 보낼 수 있다", () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  const view = fixture({ phase: "roleReveal", phaseEndsAt: NOW + 15_000, phaseDurationMs: 15_000 });
  const send = vi.fn();
  const node = (room: RoomView) => <RoleReveal view={room} offset={0} myRoleButton={null} onSeenFront={() => {}} send={send} canSend />;
  const { rerender } = render(node(view));
  expect(screen.queryByRole("button", { name: "확인" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "역할 카드 뒤집기" }));
  fireEvent.click(screen.getByRole("button", { name: "확인" }));
  expect(send).toHaveBeenCalledWith({ t: "roleReady" });
  rerender(node({ ...view, me: { ...view.me, roleReady: true } }));
  expect(screen.queryByRole("button", { name: "확인" })).toBeNull();
  expect(screen.getByText("확인했어요")).toBeTruthy();
});
