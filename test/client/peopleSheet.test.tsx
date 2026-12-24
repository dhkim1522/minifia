import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicPlayer, RoomView } from "../../shared/protocol";
import { PeopleSheet, otherPeople } from "../../src/components/PeopleSheet";
import { ChatStore } from "../../src/net/chatStore";
import { KICKED_KEEP_MS, markKicked, wasKicked } from "../../src/net/kicked";
import { useMutedPeople } from "../../src/net/mutedPeople";
import { installMemoryStorage } from "../helpers/memoryStorage";

const person = (seat: number, nickname: string, over: Partial<PublicPlayer> = {}): PublicPlayer => ({ seat, nickname, connected: true, isHost: seat === 0, ...over });
const base: RoomView = {
  code: "482175", phase: "lobby", phaseEndsAt: null, phaseDurationMs: null, serverNow: 1000, minPlayers: 4, maxPlayers: 8,
  players: [person(0, "민수"), person(1, "서준"), person(2, "지아"), person(3, "봇", { bot: true })],
  me: { seat: 0, isHost: true },
};

function open(view: RoomView = base) {
  const send = vi.fn(() => true);
  const onMute = vi.fn();
  const onClose = vi.fn();
  render(<PeopleSheet view={view} canSend send={send} muted={new Set()} onMute={onMute} onClose={onClose} />);
  return { send, onMute, onClose };
}
const face = (seat: number) => fireEvent.click(document.querySelector(`[data-face="${seat}"]`)!);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  installMemoryStorage();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("신고·차단 시트(결정 0135)", () => {
  it("나와 봇은 목록에 없다", () => {
    expect(otherPeople(base).map((p) => p.seat)).toEqual([1, 2]);
    open();
    expect(document.querySelectorAll("[data-face]")).toHaveLength(2);
    expect(document.querySelector("[data-people-actions]")).toBeNull();
  });

  it("얼굴을 누르고 이유를 누르면 신고가 간다", () => {
    const { send } = open();
    face(1);
    press("신고");
    press("음란한 말");
    expect(send).toHaveBeenCalledExactlyOnceWith({ t: "report", seat: 1, reason: "sexual" });
  });

  it("대기실의 방장은 한 번 확인하고 내보낸다", () => {
    const { send } = open();
    face(2);
    press("내보내기");
    expect(send).not.toHaveBeenCalled();
    press("내보내기");
    expect(send).toHaveBeenCalledExactlyOnceWith({ t: "kick", seat: 2 });
  });

  it("방장이 아니면 대기실에서 내보낼 수 없다", () => {
    open({ ...base, me: { seat: 1, isHost: false } });
    face(2);
    expect(screen.queryByRole("button", { name: "내보내기" })).toBeNull();
  });

  it("게임 중에는 투표하고, 다시 누르면 거둔다", () => {
    const players = [person(0, "민수"), person(1, "서준"), person(2, "지아"), person(3, "하윤")];
    const view: RoomView = { ...base, phase: "discussion", players, me: { seat: 0, isHost: true, expel: [{ seat: 1, n: 1, need: 2, mine: true }] } };
    const { send } = open(view);
    face(1);
    press(/내보내기 투표 1\/2/);
    expect(send).toHaveBeenLastCalledWith({ t: "expel", seat: 1, on: false });
    face(2);
    press("내보내기 투표");
    expect(send).toHaveBeenLastCalledWith({ t: "expel", seat: 2, on: true });
  });

  it("투표할 사람이 모자라거나 결과 화면이면 내보내기가 없다", () => {
    open({ ...base, phase: "ended" });
    face(1);
    expect(document.querySelector("[data-people-expel]")).toBeNull();
  });
});

describe("채팅 가리기", () => {
  it("가린 사람의 줄만 사라지고, 새로고침해도 남고, 다른 방에는 이어지지 않는다", () => {
    const chat = new ChatStore();
    chat.setContext({ pk: "1:0:lobby", channel: "all", epoch: 1 });
    const line = (seat: number, seq: number) => ({ t: "chat" as const, ch: "all" as const, seat, seq, text: `줄${seat}`, at: 1000 + seq });
    chat.apply(line(1, 1), 1, 1000);
    chat.apply(line(2, 2), 1, 1000);
    const seats = () => chat.visibleLines("all").map((l) => ("seat" in l ? l.seat : null));
    const first = renderHook(() => useMutedPeople("482175", base.players, chat));
    act(() => first.result.current.toggle("서준"));
    expect(seats()).toEqual([2]);
    first.unmount();
    const again = renderHook(() => useMutedPeople("482175", base.players, chat));
    expect([...again.result.current.seats]).toEqual([1]);
    act(() => again.result.current.toggle("서준"));
    expect(seats()).toEqual([1, 2]);
    act(() => again.result.current.toggle("서준"));
    expect(renderHook(() => useMutedPeople("111111", base.players, chat)).result.current.seats.size).toBe(0);
  });
});

describe("내보내진 방", () => {
  it("세 시간 동안만 기억한다", () => {
    markKicked("482175", 1000);
    expect(wasKicked("482175", 2000)).toBe(true);
    expect(wasKicked("111111", 2000)).toBe(false);
    expect(wasKicked("482175", 1000 + KICKED_KEEP_MS)).toBe(false);
  });
});
