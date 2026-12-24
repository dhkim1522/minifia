import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EXEC_VANISH_AT, EXECUTION_MS } from "../../shared/game/phases";
import type { PhaseId, RoomView } from "../../shared/protocol";
import { ChatStore } from "../../src/net/chatStore";
import { useDayFx } from "../../src/net/useDayFx";
import { visibleSeats } from "../../src/world/presence";

afterEach(() => cleanup());

const viewOf = (phase: PhaseId, n: number, dead: number[], executed?: number): RoomView => ({
  code: "000042",
  phase,
  phaseEndsAt: Date.now() + EXECUTION_MS,
  phaseDurationMs: EXECUTION_MS,
  serverNow: Date.now(),
  minPlayers: 4,
  maxPlayers: 8,
  players: ["민수", "영희", "서준", "지아", "도윤", "하나"].map((nickname, seat) => ({ seat, nickname, connected: true, isHost: seat === 0, ...(dead.includes(seat) ? { alive: false } : {}) })),
  me: { seat: 0, isHost: true, chat: "all", role: "citizen" },
  day: { n, roles: [], ...(executed === undefined ? {} : { candidate: executed, execution: { seat: executed, mafia: false } }) },
});

describe("처형 연출 표(fading)", () => {
  it("둘째 처형 장면에는 앞서 처형된 사람이 다시 서 있지 않다", () => {
    const chat = new ChatStore();
    const { result, rerender } = renderHook((p: { view: RoomView }) => useDayFx({ view: p.view, epoch: 1, chat }), { initialProps: { view: viewOf("verdict", 1, []) } });
    const show = (view: RoomView) => {
      act(() => rerender({ view }));
      return Object.keys(visibleSeats(view, result.current.fading)).map(Number);
    };
    const before = Date.now();
    expect(show(viewOf("execution", 1, [3], 3))).toContain(3);
    expect(result.current.fading.get(3)).toBeGreaterThanOrEqual(before + EXEC_VANISH_AT);
    show(viewOf("night", 1, [3]));
    show(viewOf("verdict", 2, [3]));
    const second = show(viewOf("execution", 2, [3, 5], 5));
    expect(second).toContain(5);
    expect(second).not.toContain(3);
  });
});
