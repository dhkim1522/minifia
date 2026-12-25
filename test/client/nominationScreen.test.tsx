import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../helpers/singleLineErrors";
import { installMemoryStorage } from "../helpers/memoryStorage";
import { POINT_NAME_AT } from "../../shared/game/beats";
import { POINT_PICK_MS, POINT_REVEAL_MS } from "../../shared/game/phases";
import type { ClientMessage, PhaseId, PublicPlayer, RoomView } from "../../shared/protocol";
import { readFileSync } from "node:fs";
import type { SceneLook } from "../../src/world/presence";
import type { RoomConnection } from "../../src/net/useRoomConnection";

// 동시 지목 화면(결정 0130): 모두가 한꺼번에 고르고(마감까지 바꾸기 가능) 마감 순간 손가락이 한 번에 공개된다.
// RoomScreen 을 거쳐 GameMap 을 그리고 이름표를 그리는 WorldStage 는 진짜를 쓴다. 런타임(three)만 가짜로 바꿔 건네받은 장면 표(setScene)·손사래(deny)를 기록한다. 런타임이 장면 표를 렌더러에 옮기는 일은 worldStage.test(08-12) 몫이다.
const connectionMock = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../../src/net/useRoomConnection", () => ({
  useRoomConnection: () => connectionMock.current,
}));

const rt = vi.hoisted(() => ({ scenes: [] as unknown[], denies: [] as number[], created: 0 }));
vi.mock("../../src/world/runtime", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/world/runtime")>();
  return {
    ...real,
    createWorldRuntime: () => {
      rt.created += 1;
      return {
        start: () => Promise.resolve(),
        syncPlayers: () => {},
        invalidateTagSizes: () => {},
        stopAllEmotes: () => {},
        deny: (seat: number) => rt.denies.push(seat),
        setScene: (look: unknown) => rt.scenes.push(look),
        tap: () => ({ x: 1, z: 1 }),
        notifyMoveSent: () => {},
        cancelMove: () => {},
        retry: () => Promise.resolve(),
        dispose: () => {},
        sample: () => null,
        renderer: () => null,
        characterOf: () => null,
        ring: () => null,
        shown: () => null,
        status: () => ({ status: "ready" }),
        interactiveMs: () => null,
      };
    },
  };
});

const { RoomScreen } = await import("../../src/screens/RoomScreen");

const NAMES = ["민수", "영희", "서준", "지아", "도윤", "하은", "유진", "태오"];
const NOW = 1_700_000_000_000;

const player = (seat: number, extra: Partial<PublicPlayer> = {}): PublicPlayer => ({
  seat,
  nickname: NAMES[seat] ?? `p${seat}`,
  connected: true,
  isHost: seat === 0,
  ...extra,
});

interface ViewOpts {
  phase?: PhaseId;
  count?: number;
  mySeat?: number;
  dead?: number[];
  nicknames?: string[];
  /** 고르는 구간: 이미 고른 사람 수. 기본 0 */
  picked?: number;
  /** 고르는 구간: 서버가 나에게만 돌려준 내 선택 */
  mine?: number;
  /** 있으면 공개 구간: [지목한 사람, 대상] 쌍 */
  points?: Array<[number, number]>;
  /** 단계 마감까지 남은 ms. 기본은 고르는 구간 7초, 공개 구간은 시작 순간 */
  left?: number;
}

function makeView(o: ViewOpts = {}): RoomView {
  const count = o.count ?? 5;
  const mySeat = o.mySeat ?? 0;
  const phase = o.phase ?? "nomination";
  const players = Array.from({ length: count }, (_, seat) =>
    player(seat, { ...(o.dead?.includes(seat) ? { alive: false } : {}), ...(o.nicknames?.[seat] !== undefined ? { nickname: o.nicknames[seat]! } : {}) }),
  );
  const alive = players.filter((p) => p.alive !== false).length;
  return {
    code: "000042",
    phase,
    phaseEndsAt: NOW + (o.left ?? (o.points === undefined ? 7000 : POINT_REVEAL_MS)),
    phaseDurationMs: o.points === undefined ? POINT_PICK_MS : POINT_REVEAL_MS,
    serverNow: NOW,
    minPlayers: 4,
    maxPlayers: 8,
    players,
    me: { seat: mySeat, isHost: mySeat === 0, chat: o.dead?.includes(mySeat) ? "ghost" : "all", ...(o.mine !== undefined ? { point: o.mine } : {}) },
    day: {
      n: 1,
      roles: [],
      ...(phase !== "nomination"
        ? {}
        : o.points !== undefined
        ? { points: o.points.map(([seat, target]) => ({ seat, target })) }
        : { picked: { count: o.picked ?? 0, total: alive } }),
    },
  };
}

function conn(view: RoomView, over: Partial<RoomConnection> = {}): RoomConnection {
  return {
    status: "open",
    banner: "hidden",
    view,
    offset: 0,
    epoch: 1,
    removedReason: null,
    canSend: true,
    send: vi.fn(() => true),
    onEvent: vi.fn(() => () => {}),
    reconnect: vi.fn(),
    retry: vi.fn(),
    ...over,
  };
}

const mount = (view: RoomView, over: Partial<RoomConnection> = {}) => {
  connectionMock.current = conn(view, over);
  const ui = () => <RoomScreen code="000042" token={"t".repeat(43)} onExit={() => {}} />;
  const r = render(ui());
  return {
    ...r,
    show: (v: RoomView, o: Partial<RoomConnection> = {}) => {
      const prev = connectionMock.current as RoomConnection;
      connectionMock.current = conn(v, { send: prev.send, onEvent: prev.onEvent, epoch: prev.epoch, ...o });
      r.rerender(ui());
    },
  };
};

const picks = (c: ParentNode): HTMLButtonElement[] => [...c.querySelectorAll<HTMLButtonElement>("[data-pick]")];
const pickOf = (c: ParentNode, seat: number): HTMLButtonElement | null => c.querySelector(`[data-pick="${seat}"]`);
const headOf = (c: ParentNode, seat: number): HTMLElement | null => c.querySelector(`[data-seat="${seat}"] .mv-head`);
const mineSeats = (c: ParentNode): number[] => NAMES.map((_, seat) => seat).filter((seat) => headOf(c, seat)?.getAttribute("data-mine") === "true");
const blinking = (c: ParentNode): number => c.querySelectorAll(".mv-tag.is-blink").length;
const moment = (c: ParentNode, kind: string): HTMLElement | null => c.querySelector(`[data-phase-event="${kind}"]`);
const toastText = (c: ParentNode) => c.querySelector(".mv-toast__text")?.textContent ?? "";
const lastScene = (): SceneLook => rt.scenes.at(-1) as SceneLook;
const pointers = (): Array<[number, number]> =>
  Object.entries(lastScene().seats).flatMap(([seat, s]) => (s.pointAt === undefined ? [] : [[Number(seat), s.pointAt] as [number, number]]));
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

/** 서버 오류 프레임을 흘려보내는 연결 */
function rejecting() {
  const listeners: Array<(e: { t: "error"; code: string }, meta: { epoch: number }) => void> = [];
  const onEvent = vi.fn((l: (typeof listeners)[number]) => {
    listeners.push(l);
    return () => {};
  }) as unknown as RoomConnection["onEvent"];
  return { onEvent, emit: (code: string) => act(() => listeners.forEach((l) => l({ t: "error", code }, { epoch: 1 }))) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  rt.scenes.length = 0;
  rt.denies.length = 0;
  rt.created = 0;
  installMemoryStorage();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("지목 고르기 — 이름표 하나 누르기", () => {
  it("산 사람 누구나 동시에 고른다: 나를 뺀 산 사람의 이름표가 버튼이고 깜빡인다", () => {
    for (const mySeat of [0, 3]) {
      const { container, unmount } = mount(makeView({ mySeat, dead: [4] }));
      const others = [0, 1, 2, 3].filter((s) => s !== mySeat);
      expect(picks(container).map((b) => Number(b.getAttribute("data-pick"))).sort()).toEqual(others);
      expect(blinking(container)).toBe(others.length);
      expect(pickOf(container, 2)?.getAttribute("aria-label")).toBe("서준님 지목하기");
      expect(container.querySelector('[role="group"][aria-label="지목"]')).not.toBeNull();
      unmount();
    }
  });

  it("누르면 point 를 한 번 보내고, 응답 전에도 그 이름표만 내 선택이 되며 내 캐릭터가 가리킨다", () => {
    const send = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const { container } = mount(makeView(), { send });
    fireEvent.click(pickOf(container, 2)!);
    expect(send.mock.calls).toEqual([[{ t: "point", target: 2 }]]);
    expect(mineSeats(container)).toEqual([2]);
    expect(pointers()).toEqual([[0, 2]]);
  });

  it("마감까지 다른 사람으로 바꿀 수 있고, 같은 사람을 다시 누르면 보내지 않는다", () => {
    const send = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const m = mount(makeView(), { send });
    fireEvent.click(pickOf(m.container, 2)!);
    fireEvent.click(pickOf(m.container, 2)!);
    m.show(makeView({ mine: 2, picked: 1 }));
    expect(picks(m.container).length).toBe(4);
    fireEvent.click(pickOf(m.container, 3)!);
    expect(send.mock.calls.map(([msg]) => msg)).toEqual([{ t: "point", target: 2 }, { t: "point", target: 3 }]);
    expect(mineSeats(m.container)).toEqual([3]);
    expect(pointers()).toEqual([[0, 3]]);
  });

  it("새로고침해도 서버가 돌려준 내 선택이 그대로 보인다", () => {
    const { container } = mount(makeView({ mine: 4, picked: 3 }));
    expect(mineSeats(container)).toEqual([4]);
  });

  it("탈락한 사람에게는 버튼도 깜빡임도 없다", () => {
    const { container } = mount(makeView({ dead: [0] }));
    expect(picks(container)).toEqual([]);
    expect(blinking(container)).toBe(0);
  });

  it("저장소가 막혀 있어도 고를 수 있다", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    });
    const { container } = mount(makeView());
    expect(blinking(container)).toBe(4);
    fireEvent.click(pickOf(container, 2)!);
    expect(mineSeats(container)).toEqual([2]);
  });

  it("맵을 눌러도 걷지 않는다(낮 토론에서는 걷는다)", () => {
    const tap = (c: ParentNode) => {
      const surface = c.querySelector(".mf-world__input")!;
      fireEvent.pointerDown(surface, { pointerId: 1, clientX: 100, clientY: 300, button: 0 });
      fireEvent.pointerUp(surface, { pointerId: 1, clientX: 100, clientY: 300, button: 0 });
    };
    const talkSend = vi.fn(() => true);
    const talk = mount(makeView({ phase: "discussion" }), { send: talkSend });
    tap(talk.container);
    expect(talkSend).toHaveBeenCalledWith(expect.objectContaining({ t: "move" }));
    talk.unmount();
    const send = vi.fn(() => true);
    tap(mount(makeView(), { send }).container);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("지목 고르기 — 공개 전에는 남의 선택이 없다", () => {
  it("몇 명이 골랐는지만 점으로 보이고, 내 선택 말고는 누구도 가리키지 않는다", () => {
    const m = mount(makeView({ mine: 2, picked: 1 }));
    const others = () => m.container.querySelector(".mf-world")!.innerHTML;
    const before = others();
    m.show(makeView({ mine: 2, picked: 4 }));
    expect(moment(m.container, "point-pick")?.querySelector("[role='img']")?.getAttribute("aria-label")).toBe("고른 사람 4 / 5");
    expect(others()).toBe(before);
    expect(pointers()).toEqual([[0, 2]]);
    expect(moment(m.container, "point-result")).toBeNull();
    expect(rt.denies).toEqual([]);
  });

  it("고른 사람이 늘어도 알림·채팅 줄이 없고 득표 표식도 없다", () => {
    const m = mount(makeView());
    m.show(makeView({ picked: 5 }));
    advance(2000);
    expect(toastText(m.container)).toBe("");
    expect(m.container.querySelectorAll(".mv-chat__sys").length).toBe(0);
    for (const sel of ["[data-count]", "[data-sure]", "[data-lead]", "[data-turn-block]", "[data-role-chip]"]) expect(m.container.querySelector(sel), sel).toBeNull();
  });

  it("마지막 2.5초에 화면 가운데 숫자가 셋·둘·하나로 바뀐다", () => {
    const { container } = mount(makeView({ left: 2600 }));
    const shown = () => container.querySelector("[data-moment-count]")?.getAttribute("data-moment-count") ?? null;
    expect(shown()).toBeNull();
    advance(100);
    expect(shown()).toBe("3");
    advance(800);
    expect(shown()).toBe("2");
    advance(800);
    expect(shown()).toBe("1");
    expect(picks(container).length).toBe(4); // 세는 동안에도 바꿀 수 있다
  });

  it("고르는 동안 화면이 어둡고 카메라·조명은 한 사람을 고르지 않는다", () => {
    const { container } = mount(makeView({ mine: 2, picked: 4 }));
    const dim = container.querySelector(".mf-game__dim")!;
    expect([dim.getAttribute("data-dim"), dim.getAttribute("aria-hidden")]).toEqual(["on", "true"]);
    expect(lastScene()).toMatchObject({ lighting: "vote", tension: 0, camera: { mode: "fixed", zoom: 1 } });
    expect(lastScene().focusSeat).toBeUndefined();
  });
});

describe("지목 공개", () => {
  const votes: Array<[number, number]> = [[0, 2], [1, 2], [3, 2], [2, 3]];

  it("모두의 손가락이 한 번에 나타나고 버튼은 사라진다", () => {
    const m = mount(makeView({ mine: 2, picked: 4, left: 0 }));
    m.show(makeView({ points: votes }));
    expect(pointers()).toEqual([...votes].sort((a, b) => a[0] - b[0]));
    expect(picks(m.container)).toEqual([]);
    expect(blinking(m.container)).toBe(0);
    expect(m.container.querySelector(".mf-game__dim")?.getAttribute("data-dim")).toBe("off");
  });

  it("3초 뒤에 지목당한 사람과 몇 명이 가리켰는지가 뜬다", () => {
    const { container } = mount(makeView({ points: votes }));
    expect(moment(container, "point-result")).toBeNull();
    advance(POINT_NAME_AT);
    expect(moment(container, "point-result")?.textContent).toBe("서준3명이 지목했어요");
  });

  it("표가 갈리거나 아무도 고르지 않으면 이름 없이 알린다", () => {
    for (const [points, text] of [[[[0, 2], [1, 3]], "의견이 갈렸어요"], [[], "아무도 지목하지 않았어요"]] as Array<[Array<[number, number]>, string]>) {
      const { container, unmount } = mount(makeView({ points }));
      advance(POINT_NAME_AT);
      expect(moment(container, "point-result")?.textContent).toBe(text);
      unmount();
    }
  });

  it("지목당한 사람이 손사래를 한 번 치고, 갈리면 아무도 치지 않는다", () => {
    const m = mount(makeView({ picked: 4 }));
    m.show(makeView({ points: votes }));
    m.show(makeView({ points: votes }));
    expect(rt.denies).toEqual([2]);
    m.unmount();
    rt.denies.length = 0;
    const tie = mount(makeView({ picked: 4 }));
    tie.show(makeView({ points: [[0, 2], [1, 3]] }));
    expect(rt.denies).toEqual([]);
  });

  it("공개 뒤에 다시 들어온 사람은 지난 손사래 없이 지금 결과를 바로 본다", () => {
    const { container } = mount(makeView({ points: votes, left: POINT_REVEAL_MS - POINT_NAME_AT }));
    expect(moment(container, "point-result")?.textContent).toContain("서준");
    expect(pointers().length).toBe(4);
    expect(rt.denies).toEqual([]);
    expect(toastText(container)).toBe("");
  });

  it("탈락한 사람도 같은 공개 화면을 본다", () => {
    const shown = (mySeat: number) => {
      const { container, unmount } = mount(makeView({ mySeat, dead: [4], points: votes }));
      advance(POINT_NAME_AT);
      const text = moment(container, "point-result")!.outerHTML.replace(/_r_\w+_|«\w+»/g, "");
      unmount();
      return text;
    };
    expect(shown(4)).toBe(shown(0));
  });
});

describe("지목 화면 — 거절·끊김", () => {
  it("단계가 이미 넘어가 거절되면 알림과 함께 고르지 않은 상태로 돌아오고 다시 고를 수 있다", () => {
    const { onEvent, emit } = rejecting();
    const { container } = mount(makeView(), { onEvent });
    fireEvent.click(pickOf(container, 2)!);
    emit("WRONG_PHASE");
    expect(toastText(container)).toBe("지금은 고를 수 없어요");
    expect(mineSeats(container)).toEqual([]);
    expect(pointers()).toEqual([]);
    expect(picks(container).length).toBe(4);
  });

  it("바꾸려다 거절되면 서버가 아는 앞 선택으로 돌아온다", () => {
    const { onEvent, emit } = rejecting();
    const { container } = mount(makeView({ mine: 2, picked: 1 }), { onEvent });
    fireEvent.click(pickOf(container, 3)!);
    expect(mineSeats(container)).toEqual([3]);
    emit("RATE_LIMITED");
    expect(toastText(container)).toBe("보내지 못했어요. 다시 시도해 주세요");
    expect(mineSeats(container)).toEqual([2]);
  });

  it("지목을 보낸 적 없을 때의 그 밖의 오류는 알림을 만들지 않는다", () => {
    const { onEvent, emit } = rejecting();
    const { container } = mount(makeView(), { onEvent });
    emit("RATE_LIMITED");
    expect(toastText(container)).toBe("");
  });

  it("연결이 끊긴 동안 버튼은 모두 aria-disabled 이고 눌러도 보내지 않는다", () => {
    const send = vi.fn(() => true);
    const { container } = mount(makeView(), { send, canSend: false });
    expect(picks(container).map((b) => b.getAttribute("aria-disabled"))).toEqual(["true", "true", "true", "true"]);
    fireEvent.click(pickOf(container, 2)!);
    expect(send).not.toHaveBeenCalled();
    expect(mineSeats(container)).toEqual([]);
  });

  it("소켓이 닫혀 보내지 못하면(send false) 내 선택 표시를 바꾸지 않는다", () => {
    const { container } = mount(makeView({ mine: 4 }), { send: vi.fn(() => false) });
    fireEvent.click(pickOf(container, 2)!);
    expect(mineSeats(container)).toEqual([4]);
  });
});

describe("지목 화면 — 8명·긴 닉네임", () => {
  it("산 8명: 나를 뺀 7개 버튼이 44×44 이상의 누르는 면 규칙(.mf-world__pick)을 따른다", () => {
    const { container } = mount(makeView({ count: 8 }));
    expect(picks(container).length).toBe(7);
    expect(readFileSync("src/styles/world.css", "utf8")).toMatch(/\.mf-world__pick[\s\S]*?min-(width|height):\s*44px|\.mf-world__pick[\s\S]*?padding:\s*11px/);
  });

  it("8자 닉네임을 줄이지 않고, 닉네임의 HTML 은 글자로만 그린다", () => {
    const nicknames = ["민수", "<b>영희</b>", "가나다라마바사아", "지아", "도윤"];
    const m = mount(makeView({ nicknames }));
    expect(pickOf(m.container, 2)?.textContent).toContain("가나다라마바사아");
    expect(pickOf(m.container, 2)?.getAttribute("aria-label")).toBe("가나다라마바사아님 지목하기");
    m.show(makeView({ nicknames, points: [[0, 1], [2, 1]] }));
    advance(POINT_NAME_AT);
    expect(moment(m.container, "point-result")?.textContent).toContain("<b>영희</b>");
    expect(moment(m.container, "point-result")?.querySelector("b")).toBeNull();
  });
});
