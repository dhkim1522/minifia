import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../helpers/singleLineErrors";
import { installMemoryStorage } from "../helpers/memoryStorage";
import type { RoleId } from "../../shared/game/roles";
import { setEngineForTest } from "../../src/audio/unlock";
import { faceSrc } from "../../src/net/assets";
import { makeRig } from "../helpers/soundRig";
import type { ClientMessage, InvestigationRecord, PhaseId, PublicPlayer, RoomView, SpectatePicks } from "../../shared/protocol";
import type { SceneLook } from "../../src/world/presence";
import type { RoomConnection } from "../../src/net/useRoomConnection";

// 08-18: 밤·아침 임시 틀(DAY-07, GHOST-02). RoomScreen 을 거쳐 GameMap 을 그리고 WorldStage 는 진짜를 쓴다 —
// 이름표(data-pick·data-ring-kind)는 WorldStage 가 그리는 DOM 이라서다. 런타임(three)만 가짜로 바꿔 장면 표(setScene)를 읽는다. (08-17 ghostView 와 같은 방식)
const connectionMock = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../../src/net/useRoomConnection", () => ({
  useRoomConnection: () => connectionMock.current,
}));

const rt = vi.hoisted(() => ({ scenes: [] as unknown[], created: 0, taps: 0, spectatorRing: undefined as ((seat: number) => string | undefined) | undefined }));
vi.mock("../../src/world/runtime", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/world/runtime")>();
  return {
    ...real,
    createWorldRuntime: (deps: Parameters<typeof real.createWorldRuntime>[0]) => {
      rt.created += 1;
      rt.spectatorRing = deps.spectatorRing;
      return {
        start: () => Promise.resolve(),
        syncPlayers: () => {},
        stopAllEmotes: () => {},
        deny: () => {},
        surprise: () => {},
        setScene: (look: unknown) => rt.scenes.push(look),
        tap: () => {
          rt.taps += 1;
          return { x: 1, z: 1 };
        },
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
// 0 마피아 · 1 경찰 · 2 의사 · 3 시민 · 4 마피아 · 5 시민
const JOBS: RoleId[] = ["mafia", "police", "doctor", "citizen", "mafia", "citizen", "citizen", "citizen"];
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
  /** 서버가 이 사람에게 싣는 밤 정보 */
  pick?: number;
  allyPicks?: number[];
  /** 서버가 산 마피아에게 싣는 선택 수 집계와 전원 일치 확정 좌석(결정 0061-7) */
  nightTally?: Array<{ seat: number; n: number }>;
  nightSure?: number;
  /** 탈락한 본인에게 싣는 밤 선택 */
  picks?: SpectatePicks;
  morning?: { eliminated?: number; saved?: true };
  /** 경찰 본인에게 싣는 조사 기록 */
  records?: InvestigationRecord[];
  noExecution?: "tie" | "noVotes";
}

function makeView(o: ViewOpts = {}): RoomView {
  const count = o.count ?? 6;
  const mySeat = o.mySeat ?? 0;
  const phase = o.phase ?? "night";
  const dead = o.dead ?? [];
  const meDead = dead.includes(mySeat);
  const role = JOBS[mySeat] ?? "citizen";
  const players = Array.from({ length: count }, (_, seat) => player(seat, dead.includes(seat) ? { alive: false } : {}));
  const allies = JOBS.flatMap((j, s) => (j === "mafia" && s !== mySeat && s < count ? [s] : []));
  const chat = meDead ? "ghost" : phase === "night" ? (role === "mafia" ? "mafia" : undefined) : "all";
  const view: RoomView = {
    code: "000042",
    phase,
    phaseEndsAt: NOW + 30_000,
    phaseDurationMs: 30_000,
    serverNow: NOW,
    minPlayers: 4,
    maxPlayers: 8,
    players,
    me: {
      seat: mySeat,
      isHost: mySeat === 0,
      role,
      ...(role === "mafia" ? { allies } : {}),
      ...(chat !== undefined ? { chat } : {}),
      ...(o.pick !== undefined ? { pick: o.pick } : {}),
      ...(o.allyPicks !== undefined ? { allyPicks: o.allyPicks } : {}),
      ...(o.nightTally !== undefined ? { nightTally: o.nightTally } : {}),
      ...(o.nightSure !== undefined ? { nightSure: o.nightSure } : {}),
      ...(o.records !== undefined ? { records: o.records } : {}),
    },
    day: {
      n: 1,
      roles: [],
      ...(o.morning ? { morning: o.morning } : {}),
      ...(o.noExecution ? { noExecution: { reason: o.noExecution } } : {}),
    },
  } as RoomView;
  if (meDead) {
    view.spectate = {
      seats: players.map((p) => ({ seat: p.seat, job: JOBS[p.seat] ?? "citizen" })),
      ...(o.picks ? { picks: o.picks } : {}),
    };
  }
  return view;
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

const lastScene = (): SceneLook => rt.scenes[rt.scenes.length - 1] as SceneLook;
const pickSeats = (c: ParentNode): number[] => [...c.querySelectorAll<HTMLElement>("[data-pick]")].map((b) => Number(b.dataset.pick));
const ringSeats = (c: ParentNode): number[] => [...c.querySelectorAll<HTMLElement>("[data-ring-kind]")].map((t) => Number(t.dataset.seat));

beforeEach(() => {
  rt.scenes.length = 0;
  rt.created = 0;
  rt.taps = 0;
  rt.spectatorRing = undefined;
  installMemoryStorage();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** 이 연결의 world 프레임 구독자에게 snap 한 번을 먹인다(RoomScreen 이 WorldStore 로 넘긴다). 좌표는 고정소수점 정수이고 구간은 제자리(v 0)다 */
function feedSnap(handlers: Array<(e: never, meta: { epoch: number }) => void>, pos: Record<number, [number, number]>): void {
  const ents = Object.entries(pos).map(([s, p]) => ({ s: Number(s), p: [...p], t0: NOW - 1000, v: 0 }));
  act(() => handlers.forEach((h) => h({ t: "world", k: "snap", at: NOW, ents } as never, { epoch: 1 })));
}
function withHandlers(): { handlers: Array<(e: never, meta: { epoch: number }) => void>; onEvent: RoomConnection["onEvent"] } {
  const handlers: Array<(e: never, meta: { epoch: number }) => void> = [];
  const onEvent = vi.fn((cb: unknown) => {
    handlers.push(cb as (typeof handlers)[number]);
    return () => {};
  });
  return { handlers, onEvent: onEvent as unknown as RoomConnection["onEvent"] };
}
const moves = (send: ReturnType<typeof vi.fn<(m: ClientMessage) => boolean>>): ClientMessage[] => send.mock.calls.map(([x]) => x).filter((x) => x.t === "move");
const nightSends = (send: ReturnType<typeof vi.fn<(m: ClientMessage) => boolean>>): ClientMessage[] => send.mock.calls.map(([x]) => x).filter((x) => x.t === "pick" || x.t === "move");
const tapFloor = (c: HTMLElement): void => {
  const surface = c.querySelector(".mf-world__input")!;
  fireEvent.pointerDown(surface, { pointerId: 1, clientX: 100, clientY: 300, pointerType: "touch" });
  fireEvent.pointerUp(surface, { pointerId: 1, clientX: 100, clientY: 300, pointerType: "touch" });
};

describe("밤 마피아 전용 화면 없음 (15페이즈 D-05)", () => {
  it("산 마피아 밤: 이름표 버튼(행동 대상 묶음)·접근 걷기·마피아 고리·선택 수 이름표 배지·확정 도장이 없다(서버 집계가 와도)", () => {
    const send = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const { container } = mount(makeView({ mySeat: 0, pick: 2, allyPicks: [3], nightTally: [{ seat: 2, n: 2 }], nightSure: 2 }), { send });
    expect(pickSeats(container)).toEqual([]);
    expect(container.querySelector('[role="group"][aria-label="누구를 노릴까요?"] [data-pick]')).toBeNull();
    expect(ringSeats(container)).toEqual([]);
    expect(container.querySelector('[data-ring-kind="mafia"], [data-ring-kind="mafia-ally"]')).toBeNull();
    expect(container.querySelector("[data-night-pick], [data-night-mark]")).toBeNull();
    expect(container.querySelector(".mv-head[data-count], .mv-head[data-sure]")).toBeNull();
    expect(nightSends(send)).toEqual([]);
  });

  it("밤에는 산 마피아도 걷지 못한다 — 시민·경찰·의사와 같다(15페이즈 D-05; 옛 NIGHT-07 마피아 걷기는 없어졌다)", () => {
    for (const seat of [0, 1, 2, 3]) {
      const send = vi.fn<(m: ClientMessage) => boolean>(() => true);
      const b = mount(makeView({ mySeat: seat }), { send });
      tapFloor(b.container);
      expect(moves(send), `seat ${seat}`).toHaveLength(0);
      cleanup();
    }
  });

  it("산 시민 밤: 이름표 버튼 0개", () => {
    const { container } = mount(makeView({ mySeat: 3 }));
    expect(pickSeats(container)).toEqual([]);
  });

  it("낮 시작부터 아침까지 단계가 바뀌어도 맵(WorldStage)은 같은 노드이고 다시 열리지 않는다(DAY-07)", () => {
    const m = mount(makeView({ phase: "nomination", mySeat: 3 }));
    const stage = m.container.querySelector("[data-world-stage]");
    expect(stage).not.toBeNull();
    const created = rt.created;
    for (const phase of ["night", "morning", "dayAnnounce"] as const) {
      m.show(makeView({ phase, mySeat: 3 }));
      expect(m.container.querySelector("[data-world-stage]"), phase).toBe(stage);
      expect(m.container.querySelector("main.mf-game"), phase).not.toBeNull();
    }
    expect(rt.created).toBe(created);
  });
});


const badgeOf = (c: ParentNode, seat: number): Element | null => faceOf(c, seat)?.querySelector(".mv-face__count") ?? null;
/** 한 시점의 얼굴 목록 구조 서명: 칸 수·순서·접근성 이름·묶음 이름·클래스(눌림 제외). 시점마다 같아야 한다(T-15-31) */
const faceSig = (c: ParentNode): string =>
  JSON.stringify([
    c.querySelectorAll("[data-face-list]").length,
    c.querySelector("[data-face-list]")?.getAttribute("aria-label"),
    [...c.querySelectorAll<HTMLElement>("[data-face]")].map((b) => [b.dataset.face, b.getAttribute("aria-label")?.replace(/^\S+/, "N"), b.className, b.hasAttribute("data-call"), b.getAttribute("aria-disabled")]),
  ]);

describe("마피아 선택 수 배지 — 얼굴 칸 안, 겉보기 같음의 유일한 예외 (D-05, T-15-32)", () => {
  it("산 마피아 얼굴 칸에만 선택 수(1 이상)가 숫자 배지로, 확정 칸은 check 표시(접근성 이름 '확정')로 붙는다", () => {
    const { container } = mount(makeView({ mySeat: 0, pick: 2, allyPicks: [2, 3], nightTally: [{ seat: 2, n: 2 }, { seat: 3, n: 1 }, { seat: 4, n: 0 }], nightSure: 2 }));
    expect(badgeOf(container, 3)?.textContent).toBe("1");
    expect(badgeOf(container, 4)).toBeNull();
    const sure = badgeOf(container, 2);
    expect(sure?.textContent).toBe("");
    expect(sure?.querySelector("svg")).not.toBeNull();
    expect(sure?.getAttribute("aria-label")).toBe("확정");
    expect(container.querySelectorAll(".mv-face__count")).toHaveLength(2);
  });

  it("다른 역할(시민·경찰·의사)과 유령 화면에는 집계가 섞여 와도 배지 요소가 0개다", () => {
    for (const mySeat of [1, 2, 3]) {
      const { container } = mount(makeView({ mySeat, nightTally: [{ seat: 2, n: 2 }], nightSure: 2 }));
      expect(container.querySelectorAll(".mv-face__count"), `seat ${mySeat}`).toHaveLength(0);
      cleanup();
    }
    const g = mount(makeView({ mySeat: 5, dead: [5], nightTally: [{ seat: 2, n: 2 }], nightSure: 2 }));
    expect(g.container.querySelectorAll(".mv-face__count")).toHaveLength(0);
  });

  it("배지·확정 표시가 붙어도 칸 구조·순서·클래스는 배지 없는 화면과 같다(배지 요소만 더해진다)", () => {
    const plain = mount(makeView({ mySeat: 0 }));
    const base = faceSig(plain.container);
    cleanup();
    const badged = mount(makeView({ mySeat: 0, nightTally: [{ seat: 2, n: 2 }], nightSure: 2 }));
    expect(faceSig(badged.container)).toBe(base);
    expect(badged.container.querySelector(".mv-face__count")?.className).not.toMatch(/crimson|mafia/);
  });
});

const sysLines = (c: ParentNode): string[] => [...c.querySelectorAll("[data-chat-log] > p.mv-chat__sys")].map((p) => (p.textContent ?? "").trim());
const chatChannel = (c: ParentNode): string | null => c.querySelector("[data-chat-panel]")?.getAttribute("data-chat-channel") ?? null;
// 14-02(U-2): 헤더 안내 줄은 없다 — 밤 할 일 줄은 자막 띠가 말한다. 역할별 줄과 다른 역할 줄 부재(HOST-05)는 guide.test.tsx 가 이어받는다.
const hintText = (c: ParentNode): string | null => c.querySelector(".mf-game__header .mv-phase__hint")?.textContent ?? null;
const titleText = (c: ParentNode): string | null => c.querySelector(".mf-game__header .mv-phase__title")?.textContent ?? null;

const faceSeats = (c: ParentNode): number[] => [...c.querySelectorAll<HTMLElement>("[data-face]")].map((b) => Number(b.dataset.face));
const faceOf = (c: ParentNode, seat: number): HTMLElement | null => c.querySelector<HTMLElement>(`[data-face="${seat}"]`);
const pressed = (c: ParentNode, seat: number): string | null => faceOf(c, seat)?.getAttribute("aria-pressed") ?? null;
const pickMsgs = (send: ReturnType<typeof vi.fn<(m: ClientMessage) => boolean>>): ClientMessage[] => send.mock.calls.map(([x]) => x).filter((x) => x.t === "pick");

describe("행동 대상 목록과 시민의 완료", () => {
  it("밤 능력이 있는 사람은 나를 포함한 6개 얼굴을 보고, 의사만 자신을 고를 수 있다", () => {
    for (const mySeat of [0, 1, 2]) {
      const { container } = mount(makeView({ mySeat }));
      expect(container.querySelector("[data-face-list]")?.getAttribute("aria-label"), `seat ${mySeat}`).toBe(["누구를 노릴까요?", "누구를 조사할까요?", "누구를 살릴까요?"][mySeat]);
      expect(faceSeats(container), `seat ${mySeat}`).toEqual([0, 1, 2, 3, 4, 5]);
      expect(faceOf(container, 2)?.getAttribute("aria-label")).toBe(mySeat === 2 ? "서준 고르기, 나" : "서준 고르기");
      expect(faceOf(container, 2)?.querySelector("img")?.getAttribute("src")).toBe(faceSrc(2));
      expect(container.querySelectorAll("[data-face] svg"), `seat ${mySeat}: eye·heal 0`).toHaveLength(0);
      expect(faceOf(container, mySeat)?.textContent).toContain("(나)");
      expect(faceOf(container, mySeat)).toHaveProperty("disabled", mySeat !== 2);
      const disabledCount = mySeat === 0 ? 2 : mySeat === 1 ? 1 : 0;
      expect(container.querySelectorAll('[data-face][aria-disabled="true"]')).toHaveLength(disabledCount);
      expect(container.querySelectorAll("[data-night-ally]")).toHaveLength(mySeat === 0 ? 1 : 0);
      expect(pickSeats(container)).toEqual([]);
      expect(container.querySelector("[data-chat-panel]")).toBeNull();
      expect(container.querySelectorAll("[data-face][data-call]"), `seat ${mySeat}: 빛남`).toHaveLength(6 - disabledCount);
      expect(titleText(container)).toBe("밤");
      cleanup();
    }
  });

  it("고른 칸에 역할 아이콘 대신 V 체크가 붙고 빛남이 꺼진다", () => {
    for (const mySeat of [0, 1, 2]) {
      const m = mount(makeView({ mySeat }));
      const target = mySeat === 2 ? mySeat : 3;
      fireEvent.click(faceOf(m.container, target)!);
      expect(pressed(m.container, target), `seat ${mySeat}`).toBe("true");
      expect(m.container.querySelectorAll("[data-face] svg")).toHaveLength(1); // 역할과 무관한 V 체크(고른 칸 원 안)
      expect(faceOf(m.container, target)?.querySelector(".mv-face__mark svg")).not.toBeNull();
      m.show(makeView({ mySeat, pick: target }));
      expect(m.container.querySelectorAll("[data-face][data-call]")).toHaveLength(0);
      cleanup();
    }
  });

  it("마피아 시점에서 내 카드와 동료 카드를 눌러도 선택을 보내지 않는다", () => {
    const send = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const { container } = mount(makeView({ mySeat: 0 }), { send });
    const ally = faceOf(container, 4)!;
    expect(ally).toHaveProperty("disabled", true);
    expect(ally.textContent).toContain("(동료)");
    fireEvent.click(ally);
    fireEvent.click(faceOf(container, 0)!); // 나
    expect(pickMsgs(send)).toEqual([]);
  });

  it("탈락한 좌석은 얼굴 목록에 없다", () => {
    const { container } = mount(makeView({ mySeat: 1, dead: [4] }));
    expect(faceSeats(container)).toEqual([0, 1, 2, 3, 5]);
  });

  it("얼굴을 누르면 pick 한 번과 즉시 눌림, 같은 칸 재클릭은 보내지 않고, 서버 view(me.pick)가 오면 서버 값이 이긴다", () => {
    const send = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const m = mount(makeView({ mySeat: 1 }), { send });
    fireEvent.click(faceOf(m.container, 2)!);
    expect(pickMsgs(send)).toEqual([{ t: "pick", target: 2 }]);
    expect(pressed(m.container, 2)).toBe("true");
    fireEvent.click(faceOf(m.container, 2)!);
    expect(pickMsgs(send)).toHaveLength(1);
    m.show(makeView({ mySeat: 1, pick: 3 }));
    expect(pressed(m.container, 3)).toBe("true");
    expect(pressed(m.container, 2)).toBe("false");
    // 경찰은 지도에 내 고리를 그리지 않는다(UI-SPEC: 고리는 마피아·유령 화면만)
    expect(ringSeats(m.container)).toEqual([]);
  });

  it("소켓이 닫혀 못 보냈으면(send false) 눌림도 바뀌지 않는다", () => {
    const send = vi.fn<(m: ClientMessage) => boolean>(() => false);
    const m = mount(makeView({ mySeat: 1 }), { send });
    fireEvent.click(faceOf(m.container, 2)!);
    expect(pressed(m.container, 2)).toBe("false");
  });

  it("선택이 거절되면 위 알림 '보내지 못했어요. 다시 해 보세요' 뒤 눌림이 서버 값으로 돌아간다", () => {
    const { handlers, onEvent } = withHandlers();
    const m = mount(makeView({ mySeat: 1, pick: 4 }), { onEvent });
    expect(pressed(m.container, 4)).toBe("true");
    fireEvent.click(faceOf(m.container, 3)!);
    expect(pressed(m.container, 3)).toBe("true");
    act(() => handlers.forEach((h) => h({ t: "error", code: "BAD_MESSAGE" } as never, { epoch: 1 })));
    expect(m.container.querySelector(".mv-toast__text")?.textContent).toBe("보내지 못했어요. 다시 시도해 주세요");
    expect(pressed(m.container, 3)).toBe("false");
    expect(pressed(m.container, 4)).toBe("true");
  });

  it("연결이 끊긴 동안(canSend 거짓) 모든 칸이 aria-disabled 이고 눌러도 보내지 않는다", () => {
    const send = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const { container } = mount(makeView({ mySeat: 1 }), { send, canSend: false });
    const faces = [...container.querySelectorAll<HTMLElement>("[data-face]")];
    expect(faces).toHaveLength(6);
    expect(faces.every((b) => b.getAttribute("aria-disabled") === "true")).toBe(true);
    fireEvent.click(faceOf(container, 2)!);
    expect(pickMsgs(send)).toEqual([]);
  });

  it("산 사람이 나 하나면 그 한 칸만 있다(경고 글 없음)", () => {
    const { container } = mount(makeView({ mySeat: 1, dead: [0, 2, 3, 4, 5] }));
    expect(faceSeats(container)).toEqual([1]);
  });

  it("아무것도 안 골랐으면 눌린 칸이 없고 경고 글이 없다", () => {
    const { container } = mount(makeView({ mySeat: 2 }));
    expect([...container.querySelectorAll("[data-face]")].every((b) => b.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(container.querySelector(".mf-game__panel")?.textContent).not.toMatch(/고르지|선택 안|경고/);
  });

  it("행동 줄: 산 마피아 [쪽지], 산 시민·경찰·의사 [유언]을 유지한다", () => {
    const note = mount(makeView({ mySeat: 0 })).container;
    expect(note.querySelectorAll("[data-note-button]")).toHaveLength(1);
    expect(note.querySelectorAll("[data-will-button]")).toHaveLength(0);
    cleanup();
    for (const mySeat of [1, 2, 3]) {
      const c = mount(makeView({ mySeat })).container;
      expect(c.querySelectorAll("[data-will-button]"), `seat ${mySeat}`).toHaveLength(1);
      expect(c.querySelectorAll("[data-note-button]"), `seat ${mySeat}`).toHaveLength(0);
      expect(c.querySelectorAll("[data-face-list]")).toHaveLength(1);
      cleanup();
    }
  });

  describe("하단 도크의 [쪽지]", () => {
    const bar = (o: ViewOpts): RoomView => ({ ...makeView(o), map: "bar" });
    const openTools = (c: HTMLElement) => fireEvent.click(c.querySelector('[data-dock-tab="tools"]')!);
    const noteOf = (c: ParentNode) => c.querySelector<HTMLButtonElement>("[data-note-button]");
    const noteSheet = (c: ParentNode) => c.querySelector('[data-will-sheet="note"]');

    it("산 마피아의 더 보기에는 유언과 같은 모양의 쪽지가 있고, 확정 전에는 눌러도 열리지 않고 까닭을 알린다", () => {
      const { container } = mount(bar({ mySeat: 0, pick: 2, nightTally: [{ seat: 2, n: 1 }] }));
      openTools(container);
      const note = noteOf(container)!;
      const will = container.querySelector<HTMLButtonElement>("[data-will-button]")!;
      expect(note.textContent).toBe("쪽지");
      expect(will.textContent).toBe("유언");
      expect(note.className).toBe(will.className);
      expect(note.getAttribute("aria-disabled")).toBe("true");
      expect(container.querySelector(`[id="${note.getAttribute("aria-describedby")}"]`)?.textContent).toBe("모두 같은 사람을 고르면 쓸 수 있어요");
      fireEvent.click(note);
      expect(noteSheet(container)).toBeNull();
      expect(container.querySelector(".mv-toast__text")?.textContent).toBe("모두 같은 사람을 고르면 쓸 수 있어요");
    });

    it("모두 같은 사람을 고르면 시트가 열리고 저장하면 note 를 보낸다", () => {
      const send = vi.fn<(m: ClientMessage) => boolean>(() => true);
      const { container } = mount(bar({ mySeat: 0, pick: 2, nightTally: [{ seat: 2, n: 2 }], nightSure: 2 }), { send });
      openTools(container);
      expect(noteOf(container)!.hasAttribute("aria-disabled")).toBe(false);
      fireEvent.click(noteOf(container)!);
      const sheet = noteSheet(container)!;
      fireEvent.change(sheet.querySelector("textarea")!, { target: { value: "다음은 너" } });
      fireEvent.click(sheet.querySelector("[data-will-save]")!);
      expect(send).toHaveBeenCalledWith({ t: "note", text: "다음은 너" });
    });

    it("다른 역할, 탈락한 마피아, 낮의 마피아 화면에는 쪽지의 흔적이 없다", () => {
      const cases: ViewOpts[] = [{ mySeat: 1 }, { mySeat: 2 }, { mySeat: 3 }, { mySeat: 0, dead: [0] }, { mySeat: 0, phase: "discussion" }];
      for (const o of cases) {
        const { container } = mount(bar(o));
        const tab = container.querySelector('[data-dock-tab="tools"]');
        if (tab) fireEvent.click(tab);
        expect(noteOf(container), JSON.stringify(o)).toBeNull();
        expect(container.innerHTML, JSON.stringify(o)).not.toMatch(/쪽지|모두 같은 사람/);
        cleanup();
      }
    });
  });

  it("시민은 자기를 뺀 산 사람을 고르고 pick 이 아니라 guess 를 보낸다", () => {
    const send = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const game = mount(makeView({ mySeat: 3 }), { send });
    const face = (seat: number) => game.container.querySelector<HTMLButtonElement>(`[data-face="${seat}"]`)!;
    expect(face(3).disabled).toBe(true);
    fireEvent.click(face(0));
    expect(send).toHaveBeenCalledWith({ t: "guess", target: 0 });
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ t: "pick" }));
  });

  it("유령 화면에는 얼굴 목록이 없다", () => {
    expect(mount(makeView({ mySeat: 5, dead: [5], picks: { mafia: [], police: [], doctor: [] } })).container.querySelector("[data-face-list]")).toBeNull();
  });
});

describe("밤 마피아 채팅 패널은 화면에 없다 (D-05, T-15-33)", () => {
  it("산 마피아: 채팅 패널·기록 칸·입력줄이 없고(서버 채널이 와도) 밤 알약도 없다", () => {
    const { container } = mount(makeView({ mySeat: 0 }));
    expect(chatChannel(container)).toBeNull();
    expect(container.querySelector("[data-chat-panel], .mv-chat__input, [data-chat-log]")).toBeNull();
    expect(hintText(container)).toBeNull();
    expect(container.querySelector(".mf-game__panel .mf-nightpanel")).toBeNull();
  });

  it("어느 역할 화면의 밤에도 마피아 채널 문구·'다가가' 문구가 없다(T-07-08 계열)", () => {
    for (const seat of [0, 1, 2, 3]) {
      const m = mount(makeView({ phase: "nomination", mySeat: seat }));
      m.show(makeView({ mySeat: seat }));
      expect(m.container.textContent, `seat ${seat}`).not.toContain("마피아 채팅");
      expect(m.container.textContent, `seat ${seat}`).not.toContain("마피아끼리만 보여요");
      expect(m.container.textContent, `seat ${seat}`).not.toContain("다가가");
      cleanup();
    }
    const ghost = mount(makeView({ mySeat: 5, dead: [5], picks: { mafia: [2], police: [], doctor: [] } }));
    expect(ghost.container.textContent).not.toContain("다가가");
    expect(ghost.container.textContent).not.toContain("확정");
  });
});

describe("밤 조명·이동 (UI Considerations E7 #27)", () => {
  it("밤 조명이고 산 사람은 맵을 탭해도 move 가 나가지 않는다, 유령은 나간다(A4)", () => {
    const tap = (c: HTMLElement) => {
      const surface = c.querySelector(".mf-world__input")!;
      fireEvent.pointerDown(surface, { pointerId: 1, clientX: 100, clientY: 300, pointerType: "touch" });
      fireEvent.pointerUp(surface, { pointerId: 1, clientX: 100, clientY: 300, pointerType: "touch" });
    };
    const sendL = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const l = mount(makeView({ mySeat: 3 }), { send: sendL });
    expect(lastScene().lighting).toBe("nightCitizen"); // 09-10: 밤·산 시민 편은 거의 깜깜한 조명
    tap(l.container);
    expect(sendL.mock.calls.filter(([m]) => m.t === "move")).toHaveLength(0);
    cleanup();
    const sendG = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const g = mount(makeView({ mySeat: 3, dead: [3] }), { send: sendG });
    tap(g.container);
    expect(sendG.mock.calls.filter(([m]) => m.t === "move")).toHaveLength(1);
  });

});

describe("밤 임시 틀 — 유령이 보는 밤 행동 (GHOST-02, T-08-46)", () => {
  const PICKS: SpectatePicks = { mafia: [2], police: [3], doctor: [2] };
  const ghostNight = () => makeView({ mySeat: 5, dead: [5], picks: PICKS });

  it("서버가 유령에게만 보낸 spectate.picks 만큼 대상 발밑에 고리: 한 좌석에 여럿이면 마피아 우선 하나", () => {
    const { container } = mount(ghostNight());
    expect(rt.spectatorRing?.(2)).toBe("mafia");
    expect(rt.spectatorRing?.(3)).toBe("police");
    expect(rt.spectatorRing?.(4)).toBeUndefined();
    expect(ringSeats(container)).toEqual([]);
  });

  it("밤 관전: 유령의 채팅과 역할 의상, 생존자의 역할 의상·이름표·칩 없음", () => {
    const { container } = mount(ghostNight());
    expect(chatChannel(container)).toBe("ghost");
    expect(hintText(container)).toBeNull();
    expect(pickSeats(container)).toEqual([]);
    expect(container.querySelectorAll("[data-role-chip], .mf-world__tag")).toHaveLength(0);
    expect(lastScene().seats[1]?.costume).toBeUndefined();
    expect(lastScene().seats[5]?.costume).toBe("coat");
    expect(container.querySelector(".mf-game__panel .mf-nightpanel")).toBeNull();
  });

  it("picks 가 비어 있으면(밤 선택 없음) 고리 0개", () => {
    const { container } = mount(makeView({ mySeat: 5, dead: [5], picks: { mafia: [], police: [], doctor: [] } }));
    expect(ringSeats(container)).toEqual([]);
  });

  it("산 사람 화면에는 남의 선택 고리가 없다: 산 시민 view 에 spectate.picks 가 잘못 섞여 와도 고리 0개(내가 산 사람이므로)", () => {
    const stray: RoomView = { ...makeView({ mySeat: 3 }), spectate: { seats: [], picks: PICKS } };
    expect(ringSeats(mount(stray).container)).toEqual([]);
    cleanup();
    const strayPolice: RoomView = { ...makeView({ mySeat: 1, pick: 4 }), spectate: { seats: [], picks: PICKS } };
    expect(ringSeats(mount(strayPolice).container)).toEqual([]); // 경찰의 선택은 지도 고리가 아니라 얼굴 목록이 보인다(09-15)
  });

  it("산 경찰·의사·시민 화면의 고리는 서버가 보낸 내 선택뿐이고 allyPicks 가 와도 마피아 고리가 아니다", () => {
    const police: RoomView = { ...makeView({ mySeat: 1, pick: 4 }) };
    police.me = { ...police.me, allyPicks: [2] };
    const { container } = mount(police);
    // 밤 시민 편은 지도에 내 이름표뿐이고 경찰의 선택 표시는 얼굴 목록(09-15)이 맡는다. 마피아 고리는 없다.
    expect(ringSeats(container)).toEqual([]);
    expect(container.querySelectorAll('[data-ring-kind="mafia"]')).toHaveLength(0);
  });

  it("낮 단계(지목)에는 고리가 없다 — 밤 고리 재료가 단계를 넘지 않는다", () => {
    const v = makeView({ phase: "nomination", mySeat: 5, dead: [5], picks: PICKS });
    expect(ringSeats(mount(v).container)).toEqual([]);
  });
});

// ---- Task 3: 아침 임시 틀 · 밤 탈락자 사라짐 · 처형 없음 밤 알림 (DAY-07, UI-SPEC 아침) ----

const announceText = (c: ParentNode): string => c.querySelector("[data-announce]")?.textContent ?? "";
const rosterSeats = (c: ParentNode): number[] => [...c.querySelectorAll<HTMLElement>(".mf-world__tag")].map((t) => Number(t.dataset.seat));
const GHOST_LINE = "유령 채팅 · 산 사람에게 안 보여요";

describe("아침 알림 (MORN-03, UI-SPEC 아침)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  const night = (mySeat = 3, dead: number[] = []) => makeView({ phase: "night", mySeat, dead });
  const morning = (mySeat: number, eliminated?: number, dead: number[] = [], saved = false) =>
    makeView({
      phase: "morning",
      mySeat,
      dead,
      morning: eliminated !== undefined ? { eliminated } : saved ? { saved: true } : {},
    });

  it("밤에서 아침으로 갈 때 탈락 알림과 공개 채팅이 보이고 생존자 장면에서 탈락자가 빠진다", () => {
    const m = mount(night());
    expect(announceText(m.container)).toBe("");
    expect(rosterSeats(m.container)).toEqual([3]); // 09-10: 밤 시민 편 이름표 층에는 내 이름표 하나뿐이다
    m.show(morning(3, 2, [2]));
    expect(announceText(m.container)).toBe(""); // 막이 걷히는 0.4초 전
    advance(399);
    expect(announceText(m.container)).toBe("");
    advance(1);
    expect(announceText(m.container)).toBe("서준님이 탈락했어요");
    expect(m.container.querySelector('[data-announce]')?.getAttribute("role")).toBe("status");
    const icon = m.container.querySelector<SVGElement>("[data-announce] svg");
    expect(icon?.getAttribute("width")).toBe("22");
    expect(icon?.classList.contains("is-death")).toBe(true);
    expect(m.container.querySelector("[data-announce]")?.classList.contains("is-elimination")).toBe(true);
    expect(lastScene().lighting).toBe("morning");
    expect(rosterSeats(m.container)).toEqual([0, 1, 3, 4, 5]);
    expect(lastScene().seats[2]).toBeUndefined();
    expect(m.container.querySelector('[data-seat="2"] .mv-tag')).toBeNull();
    expect(Object.values(lastScene().seats).some((look) => look.fadeAt !== undefined)).toBe(false);
    expect(chatChannel(m.container)).toBe("all");
    expect(titleText(m.container)).toBe("결과 발표");
    // 같은 시각 채팅에 같은 문장의 hot 줄(범위 all)
    expect([...m.container.querySelectorAll("[data-chat-log] > p.is-hot")].map((p) => (p.textContent ?? "").trim())).toEqual(["서준님이 탈락했어요"]);
  });

  it("무사한 아침: 0.4초에 아이콘 없는 '아무 일도 없었습니다', 전원이 그대로 서 있다", () => {
    const m = mount(night());
    m.show(morning(3));
    advance(400);
    expect(announceText(m.container)).toBe("아무 일도 없었어요");
    expect(m.container.querySelector("[data-announce] svg")).toBeNull();
    expect(rosterSeats(m.container)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("의사가 살린 아침: '의사가 한 명을 살렸어요'(heal 아이콘, 진홍 아님)가 0.4~2.8초에 뜨고 사라진다. 구출된 사람 화면과 다른 시민 화면이 같다 (T-09-41)", () => {
    const seenBy = (seat: number): string[] => {
      const m = mount(night(seat));
      m.show(morning(seat, undefined, [], true));
      advance(400);
      const out = [announceText(m.container), m.container.querySelector("[data-announce] svg")?.getAttribute("class") ?? ""];
      advance(2_399);
      out.push(announceText(m.container));
      advance(1);
      out.push(announceText(m.container) === "" ? "gone" : "still");
      cleanup();
      return out;
    };
    const saved = seenBy(2); // 의사가 지킨 좌석 자리의 시민 편 화면이라고 가정(공개 view 는 누구인지 싣지 않는다)
    const other = seenBy(3);
    expect(saved).toEqual(other);
    expect(saved[0]).toBe("의사가 한 명을 살렸어요");
    expect(saved[1]).not.toContain("is-death");
    expect(saved[2]).toBe("의사가 한 명을 살렸어요");
    expect(saved[3]).toBe("gone");
  });

  it("밤에 당한 본인(좌석 2): 아침에 유령 시작 줄이 한 번 생기고 실제 직업 의상을 본다", () => {
    const m = mount(night(2));
    expect(sysLines(m.container)).not.toContain(GHOST_LINE);
    m.show(morning(2, 2, [2]));
    expect(sysLines(m.container).filter((t) => t === GHOST_LINE)).toHaveLength(1);
    expect(m.container.querySelector("main.mf-game")?.getAttribute("data-ghost-view")).toBe("true");
    expect(chatChannel(m.container)).toBe("ghost");
    expect(m.container.querySelectorAll("[data-role-chip], .mf-world__tag")).toHaveLength(0);
    expect(lastScene().seats[2]?.costume).toBe("doctor");
  });

  it("첫 스냅샷이 아침이면(재접속) 알림이 없다", () => {
    const { container } = mount(morning(3, 2, [2]));
    expect(announceText(container)).toBe("");
    expect(lastScene().lighting).toBe("morning");
  });

  it("지목 동률·0표로 온 밤(U-5): '처형 없음' 알림이 1.4초 떴다가 사라지고, '밤이 되었습니다' 알림은 이어지지 않는다(띠가 말한다)", () => {
    const m = mount(makeView({ phase: "nomination", mySeat: 3 }));
    m.show(makeView({ phase: "night", mySeat: 3, noExecution: "tie" }));
    expect(announceText(m.container)).toBe("처형 없음");
    advance(1_399);
    expect(announceText(m.container)).toBe("처형 없음");
    advance(1);
    expect(announceText(m.container)).toBe("");
    advance(2_000);
    expect(announceText(m.container)).toBe("");
  });

  it("처형이 이뤄진 밤(U-5): 알림이 없다(처형 단계가 이미 알렸고 띠가 밤을 말한다). 재접속 첫 스냅샷 밤에도 없다", () => {
    const a = mount(makeView({ phase: "execution", mySeat: 3 }));
    a.show(makeView({ phase: "night", mySeat: 3 }));
    expect(announceText(a.container)).toBe("");
    expect(a.container.querySelector("[data-announce]")).toBeNull();
    advance(1_600);
    expect(announceText(a.container)).toBe("");
    cleanup();
    const b = mount(makeView({ phase: "night", mySeat: 3, noExecution: "tie" }));
    expect(announceText(b.container)).toBe("");
  });

  it("밤에 당한 본인(좌석 2): 다른 문장 대신 0.7초에 '암살당했습니다'(ghost 아이콘, 진홍 아님)가 2초 뜨고, 채팅 hot 줄은 다른 사람과 같은 문장이다", () => {
    const m = mount(night(2));
    m.show(morning(2, 2, [2]));
    advance(699);
    expect(announceText(m.container)).toBe("");
    advance(1);
    expect(announceText(m.container)).toBe("암살당했어요");
    const icon = m.container.querySelector<SVGElement>("[data-announce] svg");
    expect(icon?.getAttribute("width")).toBe("56");
    expect(icon?.classList.contains("is-death")).toBe(false);
    expect([...m.container.querySelectorAll("[data-chat-log] > p.is-hot")].map((p) => (p.textContent ?? "").trim())).toEqual(["서준님이 탈락했어요"]);
    advance(1_999);
    expect(announceText(m.container)).toBe("암살당했어요");
    advance(1);
    expect(announceText(m.container)).toBe("");
  });

  describe("경찰 조사 결과 (E6 #35, L8, T-09-40)", () => {
    const POLICE = 1;
    const cards = (c: ParentNode): HTMLElement[] => [...c.querySelectorAll<HTMLElement>('[data-card="eye"]')];
    const police = (phase: PhaseId, records: InvestigationRecord[], extra: Partial<ViewOpts> = {}): RoomView =>
      makeView({ phase, mySeat: POLICE, records, ...extra });

    it("경찰 화면: 알림이 2.6초에 시작해 2.2초, 2.4초에 eye 카드(제목 대상 닉네임·본문 '마피아 아님')가 이 화면 채팅에 한 장", () => {
      const m = mount(police("night", []));
      m.show(police("morning", [{ n: 1, target: 3, isMafia: false }], { morning: {} }));
      advance(2_399);
      expect(cards(m.container)).toHaveLength(0);
      expect(announceText(m.container)).toBe("");
      advance(1);
      const [card] = cards(m.container);
      expect(card?.querySelector(".mv-chat__card-title")?.textContent).toBe("지아");
      expect(card?.querySelector(".mv-chat__card-text")?.textContent).toBe("마피아 아님");
      advance(199);
      expect(announceText(m.container)).toBe("");
      advance(1);
      expect(announceText(m.container)).toBe("아무 일도 없었어요");
      advance(2_199);
      expect(announceText(m.container)).toBe("아무 일도 없었어요");
      advance(1);
      expect(announceText(m.container)).toBe("");
      expect(cards(m.container)).toHaveLength(1);
    });

    it("대상이 마피아면 본문 '마피아'", () => {
      const m = mount(police("night", []));
      m.show(police("morning", [{ n: 1, target: 4, isMafia: true }], { morning: {} }));
      advance(2_400);
      expect(cards(m.container)[0]?.querySelector(".mv-chat__card-text")?.textContent).toBe("마피아");
    });

    it("경찰이 그 밤에 안 골랐으면 카드가 없고 알림은 0.4초다", () => {
      const m = mount(police("night", []));
      m.show(police("morning", [], { morning: {} }));
      advance(400);
      expect(announceText(m.container)).toBe("아무 일도 없었어요");
      advance(3_000);
      expect(cards(m.container)).toHaveLength(0);
    });

    it("경찰이 그 밤에 당하면 조사 결과를 먼저 보고 2.6초부터 본인 결과를 본다", () => {
      const m = mount(police("night", []));
      m.show(police("morning", [{ n: 1, target: 3, isMafia: false }], { morning: { eliminated: POLICE }, dead: [POLICE] }));
      const investigation = () => m.container.querySelector('[data-phase-event="investigation-result"]');
      expect(investigation()?.textContent).toContain("지아");
      expect(investigation()?.textContent).toContain("마피아 아님");
      advance(2_399);
      expect(investigation()).not.toBeNull();
      expect(announceText(m.container)).toBe("");
      advance(1);
      expect(investigation()).toBeNull();
      expect(cards(m.container)).toHaveLength(1);
      advance(200);
      expect(announceText(m.container)).toBe("암살당했어요");
    });

    it("시민 화면에는 카드도 결과 문구도 없다", () => {
      const m = mount(makeView({ phase: "night", mySeat: 3 }));
      m.show(makeView({ phase: "morning", mySeat: 3, morning: {} }));
      expect(m.container.querySelector('[data-phase-event="investigation-result"]')).toBeNull();
      advance(5_000);
      expect(cards(m.container)).toHaveLength(0);
      expect(m.container.textContent).not.toContain("마피아 아님");
    });

    it("재접속 첫 스냅샷이 아침(경찰 기록 있음)이면 카드도 알림도 없다", () => {
      const m = mount(police("morning", [{ n: 1, target: 3, isMafia: false }], { morning: {} }));
      advance(5_000);
      expect(cards(m.container)).toHaveLength(0);
      expect(announceText(m.container)).toBe("");
    });
  });

  it("고정 테이블 화면(.mf-dt)은 낮 시작부터 아침까지 어느 단계에서도 그려지지 않는다(DAY-07)", () => {
    const phases: PhaseId[] = ["dayAnnounce", "discussion", "nomination", "defense", "verdict", "execution", "night", "morning"];
    for (const phase of phases) {
      const { container } = mount(makeView({ phase, mySeat: 3, ...(phase === "morning" ? { morning: {} } : {}) }));
      expect(container.querySelector("main.mf-game"), phase).not.toBeNull();
      expect(container.querySelector(".mf-dt"), phase).toBeNull();
      cleanup();
    }
  });
});

// ---- 09-15 Task 3: 시민 편 어둠 표식 + 긴장 비네트 (NIGHT-10, L3·L10, E3 #20~#22) ----

describe("밤 시민 편 — 어둠 표식과 긴장 비네트 (NIGHT-10, E3 #20~#22)", () => {
  const vignettes = (c: ParentNode): HTMLElement[] => [...c.querySelectorAll<HTMLElement>('[data-tension-pulse="true"]')];
  const darkOf = (c: ParentNode): string | null => c.querySelector("main.mf-game")?.getAttribute("data-night-dark") ?? null;
  const cued = (c: ParentNode): boolean => vignettes(c)[0]?.classList.contains("is-cue") === true;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(NOW);
    vi.spyOn(Math, "random").mockReturnValue(0); // 큐 2개: 5000ms, 9000ms (planTensionCues)
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    sessionStorage.removeItem("minifia:e2e");
    window.history.replaceState({}, "", "/");
    delete window.__mfTension;
  });

  it("밤 산 시민·경찰·의사: 게임 맵 루트에 data-night-dark='true'(세 역할 같은 값)와 aria-hidden 비네트 하나, 산 마피아·유령·낮·아침 화면에는 둘 다 없다", () => {
    const values: Array<string | null> = [];
    for (const seat of [1, 2, 3]) {
      const { container } = mount(makeView({ mySeat: seat }));
      values.push(darkOf(container));
      expect(vignettes(container), `seat ${seat}`).toHaveLength(1);
      expect(vignettes(container)[0]?.getAttribute("aria-hidden")).toBe("true");
      cleanup();
    }
    expect(values).toEqual(["true", "true", "true"]);
    const none: Array<[string, RoomView]> = [
      ["산 마피아", makeView({ mySeat: 0 })],
      ["유령", makeView({ mySeat: 3, dead: [3] })],
      ["토론", makeView({ phase: "discussion", mySeat: 3 })],
      ["아침", makeView({ phase: "morning", mySeat: 3, morning: {} })],
    ];
    for (const [name, view] of none) {
      const { container } = mount(view);
      expect(darkOf(container), name).toBeNull();
      expect(vignettes(container), name).toHaveLength(0);
      cleanup();
    }
  });

  it("비네트는 이름표 층 아래에 있다(맵 상자 안, 이름표 층보다 앞) — 이름표가 비네트 위에 그려진다", () => {
    const { container } = mount(makeView({ mySeat: 3 }));
    const v = vignettes(container)[0]!;
    const tags = container.querySelector(".mf-world__tags")!;
    expect(v.closest("[data-world-stage]")).not.toBeNull();
    expect(tags.contains(v)).toBe(false);
    expect(v.compareDocumentPosition(tags) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("밤이 끝나 단계가 바뀌면 비네트가 사라진다", () => {
    const m = mount(makeView({ mySeat: 3 }));
    expect(vignettes(m.container)).toHaveLength(1);
    m.show(makeView({ phase: "morning", mySeat: 3, morning: {} }));
    expect(vignettes(m.container)).toHaveLength(0);
    expect(darkOf(m.container)).toBeNull();
  });

  it("큐 시각에 강한 맥박 클래스(is-cue)가 잠깐 붙었다 떨어진다. 평소에는 맥박 클래스(is-beat)가 있다", () => {
    const m = mount(makeView({ mySeat: 3 }));
    expect(vignettes(m.container)[0]?.classList.contains("is-beat")).toBe(true);
    expect(cued(m.container)).toBe(false);
    act(() => void vi.advanceTimersByTime(4_999));
    expect(cued(m.container)).toBe(false);
    act(() => void vi.advanceTimersByTime(2));
    expect(cued(m.container)).toBe(true);
    act(() => void vi.advanceTimersByTime(1_400));
    expect(cued(m.container)).toBe(false);
    act(() => void vi.advanceTimersByTime(3_000)); // 9000ms 의 두 번째 큐
    expect(cued(m.container)).toBe(true);
  });

  it("모션 줄이기: 맥박 클래스·큐가 없고 인라인 불투명도가 0.4 로 고정이다", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    const m = mount(makeView({ mySeat: 3 }));
    const v = vignettes(m.container)[0]!;
    expect(v.classList.contains("is-beat")).toBe(false);
    expect(v.style.opacity).toBe("0.4");
    act(() => void vi.advanceTimersByTime(30_000));
    expect(v.classList.contains("is-cue")).toBe(false);
  });

  it("?e2e=1 문맥에서는 큐가 울릴 때마다 window.__mfTension 에 시각이 쌓이고, 언마운트하면 남은 큐가 멈춘다", () => {
    vi.stubEnv("DEV", false);
    window.history.replaceState({}, "", "/?e2e=1");
    const m = mount(makeView({ mySeat: 3 }));
    expect(window.__mfTension ?? []).toEqual([]);
    act(() => void vi.advanceTimersByTime(5_001));
    expect(window.__mfTension).toHaveLength(1);
    m.unmount();
    act(() => void vi.advanceTimersByTime(30_000));
    expect(window.__mfTension).toHaveLength(1);
  });

  it("개발 빌드가 아니고 ?e2e=1 도 없으면 큐가 울려도 window.__mfTension 이 없다", () => {
    vi.stubEnv("DEV", false);
    mount(makeView({ mySeat: 3 }));
    act(() => void vi.advanceTimersByTime(30_000));
    expect(window.__mfTension).toBeUndefined();
  });

  it("L10: 밤 산 시민 DOM 에는 내 이름표 외 이름표가 없고 직업 칩·채팅 패널도 없다", () => {
    const { container } = mount(makeView({ mySeat: 3 }));
    expect(rosterSeats(container)).toEqual([3]);
    expect(container.querySelectorAll("[data-role-chip]")).toHaveLength(0);
    expect(container.querySelectorAll("[data-chat-panel]")).toHaveLength(0);
  });
});

// ---- 12-09: 밤 소리 갈래 — RoomScreen 이 계산한 visualCues 불리언 하나로만 갈리고 두 갈래의 소리는 같다 (D-11, LS-3) ----

describe("밤 소리: 시각 큐 갈래와 소리 전용 갈래는 같은 소리 id 와 같은 큐 개수를 낸다 (LS-3, T-12-33)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(NOW);
    vi.spyOn(Math, "random").mockReturnValue(0); // 큐 2개: 5000ms, 9000ms
  });
  afterEach(() => {
    setEngineForTest(null);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** 한 사람의 밤 진입 → 9.1초 동안 엔진 로그 */
  function nightLog(mySeat: number, opts: { dead?: number[]; reduced?: boolean } = {}): string[] {
    const rig = makeRig();
    setEngineForTest(rig.engine);
    if (opts.reduced === true) vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    vi.setSystemTime(NOW); // 앞 사람의 9.1초가 이 사람의 밤 마감을 앞지르지 않게
    const m = mount(makeView({ phase: "execution", mySeat, ...(opts.dead ? { dead: opts.dead } : {}) }));
    m.show(makeView({ mySeat, ...(opts.dead ? { dead: opts.dead } : {}) }));
    act(() => void vi.advanceTimersByTime(9_100)); // 시각 맥박(시민 편)은 이 타이머로 큐를 낸다
    act(() => rig.fake.clock.advance(9_100)); // 소리 전용 스케줄러(그 밖)는 엔진 시계로 낸다
    const log = rig.engine.log().map((e) => e.id);
    m.unmount();
    cleanup();
    vi.unstubAllGlobals();
    return log;
  }

  it("산 시민·경찰·의사(시각 큐)·산 마피아·유령·모션 줄이기 시민(소리 전용)의 밤 로그가 같다", () => {
    const logs = [nightLog(3), nightLog(1), nightLog(2), nightLog(0), nightLog(3, { dead: [3] }), nightLog(3, { reduced: true })];
    const night = (l: string[]): string[] => l.filter((id) => id === "bed.night" || id === "night.fall" || id === "night.cue");
    for (const l of logs) {
      expect(night(l)).toEqual(["bed.night", "night.fall", "night.cue", "night.cue"]);
      // 14-03: 밤 진입의 사회자 알림음 ui.host 는 공개 단계 전환이라 모든 역할이 정확히 한 번씩 듣는다(밤 무음 LS-7 의 유일한 예외). 그 밖 ui.* 는 0
      expect(l.filter((id) => id.startsWith("ui.") && id !== "ui.host")).toEqual([]);
      expect(l.filter((id) => id === "ui.host")).toHaveLength(1);
    }
  });
});
