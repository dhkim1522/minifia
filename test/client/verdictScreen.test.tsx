import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../helpers/singleLineErrors";
import { installMemoryStorage } from "../helpers/memoryStorage";
import type { ClientMessage, PhaseId, PublicPlayer, RoomView } from "../../shared/protocol";
import { FLIP_FROM_AT, FLIP_LAST_AT, FLIP_RESULT_AT } from "../../shared/game/beats";
import { DEFENSE_MS, EXEC_HUSH_AT, EXEC_REVEAL_AT, EXEC_VANISH_AT, EXECUTION_MS, PIN_OFF_EXEC_AT, VERDICT_CAST_MS, VERDICT_REVEAL_MS, VERDICT_SPARED_MS } from "../../shared/game/phases";
import { DAY_COPY } from "../../src/game/dayView";
import type { SceneLook } from "../../src/world/presence";
import type { RoomConnection } from "../../src/net/useRoomConnection";

// 최후 변론 → 생사 투표(던지기 → 공개) → 처형(정체 공개) 화면(결정 0130). RoomScreen 을 거쳐 GameMap 을 그리고 WorldStage 는 진짜를 쓴다.
// 런타임(three)만 가짜로 바꿔 건네받은 장면 표(setScene)에서 조명·카메라·핀을 읽는다. 박자 하나하나의 그림은 dayMoment.test 가 본다.
const connectionMock = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../../src/net/useRoomConnection", () => ({
  useRoomConnection: () => connectionMock.current,
}));

// 키보드 열림은 측정 훅을 가짜로 바꿔 시험이 정한다(훅 자체는 gameMap.test 가 고정한다)
const kb = vi.hoisted(() => ({ open: false }));
vi.mock("../../src/net/useMapInsets", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/net/useMapInsets")>();
  const { useRef } = await import("react");
  return {
    ...real,
    useMapInsets: () => ({
      rootRef: useRef(null),
      headerRef: useRef(null),
      panelRef: useRef(null),
      inputRef: useRef(null),
      kbOpen: kb.open,
      stageInsets: undefined,
    }),
  };
});

const rt = vi.hoisted(() => ({ scenes: [] as unknown[], created: 0 }));
vi.mock("../../src/world/runtime", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/world/runtime")>();
  return {
    ...real,
    createWorldRuntime: () => {
      rt.created += 1;
      return {
        start: () => Promise.resolve(),
        syncPlayers: () => {},
        stopAllEmotes: () => {},
        deny: () => {},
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
  /** 지목당한 사람(변론자) 좌석. 기본 3 */
  candidate?: number;
  dead?: number[];
  /** 던지는 구간: 이미 던진 좌석들. 서버는 누가 어느 쪽인지 보내지 않는다 */
  voted?: number[];
  /** 있으면 공개 구간의 집계 */
  tally?: { yes: number; no: number; passed: boolean };
  /** 내 투표(본인에게만 오는 값) */
  verdictVote?: boolean;
  /** 처형 단계의 정체(마피아 여부) */
  mafia?: boolean;
  /** 단계 마감까지 남은 ms. 기본은 던지는 구간 6초, 나머지는 구간 시작 순간 */
  left?: number;
  nicknames?: string[];
}

const spanOf = (o: ViewOpts): number => {
  if (o.phase === "defense") return DEFENSE_MS;
  if (o.phase === "execution") return EXECUTION_MS;
  if (o.tally !== undefined) return o.tally.passed ? VERDICT_REVEAL_MS : VERDICT_SPARED_MS;
  return 6000;
};

function makeView(o: ViewOpts = {}): RoomView {
  const count = o.count ?? 5;
  const mySeat = o.mySeat ?? 0;
  const phase = o.phase ?? "verdict";
  const candidate = o.candidate ?? 3;
  const players = Array.from({ length: count }, (_, seat) =>
    player(seat, { ...(o.dead?.includes(seat) ? { alive: false } : {}), ...(o.nicknames?.[seat] !== undefined ? { nickname: o.nicknames[seat]! } : {}) }),
  );
  return {
    code: "000042",
    phase,
    phaseEndsAt: NOW + (o.left ?? spanOf(o)),
    phaseDurationMs: phase === "verdict" && o.tally === undefined ? VERDICT_CAST_MS : spanOf(o),
    serverNow: NOW,
    minPlayers: 4,
    maxPlayers: 8,
    players,
    me: {
      seat: mySeat,
      isHost: mySeat === 0,
      chat: o.dead?.includes(mySeat) ? "ghost" : "all",
      ...(o.verdictVote !== undefined ? { verdictVote: o.verdictVote } : {}),
    },
    day: {
      n: 1,
      roles: [],
      candidate,
      ...(phase === "verdict" ? (o.tally !== undefined ? { verdictCount: o.tally } : { voted: o.voted ?? [] }) : {}),
      ...(phase === "execution" && o.mafia !== undefined ? { execution: { seat: candidate, mafia: o.mafia } } : {}),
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

/** 서버 오류 프레임을 흘려보내는 연결 */
function rejecting() {
  const listeners: Array<(e: { t: "error"; code: string }, meta: { epoch: number }) => void> = [];
  const onEvent = vi.fn((l: (typeof listeners)[number]) => {
    listeners.push(l);
    return () => {};
  }) as unknown as RoomConnection["onEvent"];
  return { onEvent, emit: (code: string) => act(() => listeners.forEach((l) => l({ t: "error", code }, { epoch: 1 }))) };
}

const verdictBtns = (c: ParentNode): HTMLButtonElement[] => [...c.querySelectorAll<HTMLButtonElement>("[data-verdict]")];
const verdictBtn = (c: ParentNode, v: "yes" | "no"): HTMLButtonElement | null => c.querySelector(`[data-verdict="${v}"]`);
const pressed = (c: ParentNode): string[] => verdictBtns(c).filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.getAttribute("data-verdict")!);
const moment = (c: ParentNode, kind: string): HTMLElement | null => c.querySelector(`[data-phase-event="${kind}"]`);
const momentTitle = (c: ParentNode, kind: string): string => moment(c, kind)?.querySelector("h2")?.textContent ?? "";
const dots = (c: ParentNode): string | undefined => c.querySelector("[data-moment-dots]")?.getAttribute("data-moment-dots") ?? undefined;
const flips = (c: ParentNode): string[] => [...c.querySelectorAll("[data-flip]")].map((el) => el.getAttribute("data-flip")!);
const titleOf = (c: ParentNode): string => c.querySelector(".mv-phase__title")?.textContent ?? "";
const hintOf = (c: ParentNode): string => c.querySelector(".mv-phase__hint")?.textContent ?? "";
const chatInput = (c: ParentNode): HTMLInputElement => c.querySelector<HTMLInputElement>("[data-chat-input]")!;
const dimOf = (c: ParentNode): string | null => c.querySelector(".mf-game__dim")?.getAttribute("data-dim") ?? null;
const seatTag = (c: ParentNode, seat: number): Element | null => c.querySelector(`[data-seat="${seat}"]`);
const hotLines = (c: ParentNode): string[] => [...c.querySelectorAll(".mv-chat__sys.is-hot")].map((el) => el.textContent ?? "");
const lastScene = (): SceneLook => rt.scenes[rt.scenes.length - 1] as SceneLook;
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });
const reduceMotion = () =>
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  rt.scenes.length = 0;
  rt.created = 0;
  kb.open = false;
  installMemoryStorage();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("최후 변론 — 지목당한 한 사람만 말한다", () => {
  const defense = (mySeat = 0, extra: ViewOpts = {}) => makeView({ phase: "defense", mySeat, count: 6, ...extra });

  it("제목은 '최후 변론'이고 헤더 안내 줄은 없다(띠가 말한다)", () => {
    for (const mySeat of [0, 3]) {
      const { container, unmount } = mount(defense(mySeat));
      expect(titleOf(container)).toBe("최후 변론");
      expect(hintOf(container)).toBe("");
      unmount();
    }
  });

  it("변론자의 입력줄은 열려 있고 쓴 말이 서버로 간다", () => {
    const send = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const { container } = mount(defense(3), { send });
    const input = chatInput(container);
    expect(input.disabled).toBe(false);
    fireEvent.change(input, { target: { value: "저 아니에요" } });
    fireEvent.submit(input.closest("form")!);
    expect(send.mock.calls.map(([m]) => m).filter((m) => m.t === "chat")).toEqual([expect.objectContaining({ t: "chat", text: "저 아니에요" })]);
  });

  it("나머지 산 사람은 입력줄이 잠겨 제출해도 chat 이 가지 않는다", () => {
    const send = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const { container } = mount(defense(0), { send });
    const input = chatInput(container);
    expect(input.disabled).toBe(true);
    fireEvent.submit(input.closest("form")!);
    expect(send.mock.calls.map(([m]) => m).filter((m) => m.t === "chat")).toEqual([]);
  });

  it("누를 투표가 없고 이름표에 득표 표시도 없다", () => {
    const { container } = mount(defense());
    expect(verdictBtns(container)).toEqual([]);
    expect(container.querySelector("[data-end-discussion]")).toBeNull();
    expect(container.querySelector("[data-pick]")).toBeNull();
    expect(container.querySelectorAll(".mv-head[data-count], .mv-head[data-sure], [data-lead]").length).toBe(0);
  });

  it("조명 trial, 긴장 0, 카메라 고정이고 조명은 변론자를 비춘다", () => {
    mount(defense());
    expect(lastScene()).toMatchObject({ lighting: "trial", tension: 0, camera: { mode: "fixed" }, pin: { seat: 3 } });
  });
});

describe("생사 투표 던지기 — 동시에, 이름 없이", () => {
  it("변론자를 뺀 산 사람 모두에게 살린다 → 처형 순서로 버튼 둘이 있다", () => {
    for (const mySeat of [0, 1, 4]) {
      const { container, unmount } = mount(makeView({ mySeat }));
      expect(verdictBtns(container).map((b) => b.getAttribute("data-verdict")), `seat ${mySeat}`).toEqual(["no", "yes"]);
      expect(verdictBtns(container).map((b) => b.textContent)).toEqual(["살리기", "처형하기"]);
      expect(momentTitle(container, "verdict")).toBe("지아님을 처형할까요?");
      expect(pressed(container)).toEqual([]);
      unmount();
    }
  });

  it("변론자와 탈락자에게는 버튼이 없고 던진 수만 보인다", () => {
    for (const [mySeat, dead] of [[3, []], [4, [4]]] as Array<[number, number[]]>) {
      const { container, unmount } = mount(makeView({ mySeat, dead, voted: [0, 1] }));
      expect(verdictBtns(container), `seat ${mySeat}`).toEqual([]);
      expect(dots(container)).toBe(dead.length > 0 ? "2/3" : "2/4");
      unmount();
    }
  });

  it("누르면 verdict 를 보내고 바로 눌린 표시가 된다. 마감 전에는 바꿀 수 있다", () => {
    const send = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const { container } = mount(makeView(), { send });
    fireEvent.click(verdictBtn(container, "yes")!);
    expect(send).toHaveBeenLastCalledWith({ t: "verdict", agree: true });
    expect(pressed(container)).toEqual(["yes"]);
    fireEvent.click(verdictBtn(container, "no")!);
    expect(send).toHaveBeenLastCalledWith({ t: "verdict", agree: false });
    expect(pressed(container)).toEqual(["no"]);
  });

  it("서버 값이 오면 서버 값이 이긴다", () => {
    const m = mount(makeView());
    fireEvent.click(verdictBtn(m.container, "yes")!);
    m.show(makeView({ verdictVote: false, voted: [0] }));
    expect(pressed(m.container)).toEqual(["no"]);
  });

  it("보내지 못했으면(send false·연결 끊김) 눌린 표시를 바꾸지 않는다", () => {
    const send = vi.fn<(m: ClientMessage) => boolean>(() => false);
    const a = mount(makeView(), { send });
    fireEvent.click(verdictBtn(a.container, "yes")!);
    expect(pressed(a.container)).toEqual([]);
    a.unmount();
    const off = vi.fn<(m: ClientMessage) => boolean>(() => true);
    const b = mount(makeView(), { send: off, canSend: false });
    fireEvent.click(verdictBtn(b.container, "yes")!);
    expect(off).not.toHaveBeenCalled();
    expect(pressed(b.container)).toEqual([]);
  });

  it("서버가 거절하면 서버가 아는 내 표로 되돌린다", () => {
    const { onEvent, emit } = rejecting();
    const { container } = mount(makeView({ verdictVote: false, voted: [0] }), { onEvent });
    fireEvent.click(verdictBtn(container, "yes")!);
    expect(pressed(container)).toEqual(["yes"]);
    emit("WRONG_PHASE");
    expect(pressed(container)).toEqual(["no"]);
  });

  it("남이 던지면 점만 늘어난다: 이름·방향·이름표 표시가 없다", () => {
    const m = mount(makeView());
    expect(dots(m.container)).toBe("0/4");
    m.show(makeView({ voted: [1, 2, 4] }));
    expect(dots(m.container)).toBe("3/4");
    expect(m.container.querySelector("[data-moment-dots]")?.getAttribute("aria-label")).toBe("던진 사람 3 / 4");
    expect(flips(m.container)).toEqual([]);
    expect(m.container.querySelectorAll("[data-done], .mv-head[data-count], .mv-head[data-sure]").length).toBe(0);
    expect(moment(m.container, "verdict")!.textContent).not.toMatch(/영희|서준|도윤/);
    expect(m.container.querySelector(".mf-world__tags")!.innerHTML).not.toMatch(/data-verdict|살리기|처형/);
  });

  it("내 역할이 무엇이든 생사 투표 카드는 글자 하나까지 같다", () => {
    const html = (["mafia", "police", "doctor", "citizen"] as const).map((role) => {
      const view = makeView({ voted: [1] });
      const { container, unmount } = mount({ ...view, me: { ...view.me, role } });
      const out = moment(container, "verdict")!.outerHTML.replace(/id="[^"]*"|aria-labelledby="[^"]*"/g, "");
      unmount();
      return out;
    });
    expect(new Set(html).size).toBe(1);
  });

  it("헤더는 '생사 투표'이고 안내 줄이 없다. 버튼은 장면 위 카드에 있고 아래 패널에는 없다", () => {
    const { container } = mount(makeView());
    expect(titleOf(container)).toBe("생사 투표");
    expect(hintOf(container)).toBe("");
    expect(container.querySelector("[data-world-panel] [data-verdict-row]")).toBeNull();
    expect(container.querySelector("[data-pick]")).toBeNull();
    expect(container.querySelector(".mv-chat")).not.toBeNull();
  });

  it("장면은 최후 변론에서 끊기지 않는다: 같은 조명·고정 카메라·변론자를 비추는 조명", () => {
    const m = mount(makeView({ phase: "defense" }));
    const before = lastScene();
    m.show(makeView());
    expect(lastScene().lighting).toBe(before.lighting);
    expect(lastScene().camera.mode).toBe("fixed");
    expect(lastScene().pin).toMatchObject({ seat: 3 });
  });

  it("키보드가 열리면 카드가 숨고 채팅은 남으며, 닫으면 고른 표와 함께 돌아온다", () => {
    const m = mount(makeView({ verdictVote: true, voted: [0] }));
    kb.open = true;
    m.show(makeView({ verdictVote: true, voted: [0] }));
    expect(moment(m.container, "verdict")).toBeNull();
    expect(m.container.querySelector(".mv-chat")).not.toBeNull();
    kb.open = false;
    m.show(makeView({ verdictVote: true, voted: [0] }));
    expect(pressed(m.container)).toEqual(["yes"]);
  });

  it("버튼에는 어느 쪽을 권하는 색(진홍·놋쇠)이 없다", () => {
    const rules = readFileSync("src/styles/v2.css", "utf8").split("\n").filter((l) => l.startsWith(".mv-verdict"));
    expect(rules.length).toBeGreaterThan(0);
    for (const l of rules) expect(l).not.toMatch(/crimson|brass/);
  });
});

describe("생사 투표 공개 — 표를 하나씩 뒤집는다", () => {
  const passed = { yes: 3, no: 1, passed: true };
  const spared = { yes: 1, no: 3, passed: false };

  it("버튼이 사라지고 덮인 표가 하나씩 뒤집힌 뒤에야 결과가 나온다", () => {
    const m = mount(makeView({ verdictVote: true, voted: [0, 1, 2, 4] }));
    m.show(makeView({ verdictVote: true, tally: passed }));
    expect(verdictBtns(m.container)).toEqual([]);
    expect(flips(m.container)).toEqual(["covered", "covered", "covered", "covered"]);
    expect(momentTitle(m.container, "verdict-result")).toBe("지아");
    advance(FLIP_FROM_AT);
    expect(flips(m.container).filter((f) => f !== "covered")).toHaveLength(1);
    advance(FLIP_RESULT_AT - FLIP_FROM_AT - 1);
    expect(momentTitle(m.container, "verdict-result")).not.toBe("처형");
    advance(1);
    expect(momentTitle(m.container, "verdict-result")).toBe("처형");
    expect(flips(m.container).sort()).toEqual(["no", "yes", "yes", "yes"]);
  });

  it("한 표로 갈리는 판은 마지막 표 앞에서 '마지막 한 표'로 멈춘다", () => {
    const { container } = mount(makeView({ tally: { yes: 2, no: 2, passed: false } }));
    advance(FLIP_LAST_AT);
    expect(momentTitle(container, "verdict-result")).toBe("마지막 한 표");
    expect(moment(container, "verdict-result")!.classList.contains("is-last")).toBe(true);
  });

  it("살아나면 '살았다'와 함께 정체는 끝까지 비밀이라고만 말한다", () => {
    const { container } = mount(makeView({ tally: spared }));
    advance(FLIP_RESULT_AT);
    expect(momentTitle(container, "verdict-result")).toBe("살아남았어요");
    expect(moment(container, "verdict-result")!.textContent).toContain("정체는 끝까지 비밀이에요");
    expect(container.textContent).not.toMatch(/마피아였어요|마피아가 아니었어요/);
  });

  it("누가 어느 쪽에 던졌는지는 공개 중에도 없다", () => {
    const { container } = mount(makeView({ tally: passed }));
    advance(FLIP_RESULT_AT);
    expect(moment(container, "verdict-result")!.textContent).not.toMatch(/민수|영희|서준|도윤/);
    expect(container.querySelectorAll("[data-done]").length).toBe(0);
  });
});

describe("처형 — 정체 공개", () => {
  const cast = (extra: ViewOpts = {}) => makeView({ count: 8, candidate: 4, tally: { yes: 6, no: 1, passed: true }, ...extra });
  const exec = (extra: ViewOpts = {}) => makeView({ phase: "execution", count: 8, candidate: 4, dead: [4], mafia: true, ...extra });
  const enter = (to: RoomView = exec(), from: RoomView = cast()) => {
    const m = mount(from);
    m.show(to);
    return m;
  };

  it("4.0초 전에는 마피아든 아니든 화면이 글자 하나까지 같다", () => {
    const shots = [true, false].map((mafia) => {
      vi.setSystemTime(NOW);
      const m = enter(exec({ mafia }));
      const out: string[] = [];
      for (const ms of [0, EXEC_HUSH_AT, EXEC_REVEAL_AT - EXEC_HUSH_AT - 1]) {
        advance(ms);
        out.push(m.container.innerHTML.replace(/_r_\w+_|«\w+»|:r\w+:/g, "id"));
      }
      m.unmount();
      return out;
    });
    expect(shots[0]).toEqual(shots[1]);
    expect(shots[0]!.join("")).not.toMatch(/마피아였어요|마피아가 아니었어요/);
  });

  it("4.0초에 정체가 크게 열리고 채팅에 한 줄 남는다", () => {
    for (const [mafia, text, cls] of [[true, "마피아였어요", "mf-moment--red"], [false, "마피아가 아니었어요", "mf-moment--cold"]] as const) {
      vi.setSystemTime(NOW);
      const m = enter(exec({ mafia }));
      expect(hotLines(m.container)).toEqual([]);
      advance(EXEC_REVEAL_AT);
      expect(momentTitle(m.container, "execution")).toBe(text);
      expect(moment(m.container, "execution")!.classList.contains(cls)).toBe(true);
      expect(moment(m.container, "execution")!.textContent).toContain("도윤");
      expect(hotLines(m.container)).toEqual([DAY_COPY.executedText("도윤", mafia)]);
      m.unmount();
    }
  });

  it("경찰·의사 같은 직업 이름은 끝까지 나오지 않는다(마피아 여부만)", () => {
    const m = enter(exec({ mafia: false }));
    for (const ms of [0, EXEC_REVEAL_AT, 4000]) {
      advance(ms);
      for (const word of ["경찰", "의사", "시민"]) expect(m.container.textContent).not.toContain(word);
      expect(m.container.querySelector("[data-role-chip]")).toBeNull();
    }
  });

  it("처형된 사람은 사라지는 순간까지 산 모습으로 서 있고, 그때부터 먼지로 흩어진다", () => {
    const m = enter();
    expect(lastScene().seats[4]).toEqual(expect.objectContaining({ show: true, ghost: false, fadeAt: NOW + EXEC_VANISH_AT }));
    expect(seatTag(m.container, 4)).not.toBeNull();
    advance(EXEC_VANISH_AT);
    expect(lastScene().seats[4]).toMatchObject({ show: true, ghost: false, fadeAt: NOW + EXEC_VANISH_AT });
    expect(lastScene().seats[3]?.fadeAt).toBeUndefined();
  });

  it("새로고침한 사람도 지금 박자부터 이어서 본다", () => {
    const before = mount(exec({ left: EXECUTION_MS - 1000 }));
    expect(moment(before.container, "execution")).toBeNull();
    expect(lastScene().seats[4]).toMatchObject({ show: true, ghost: false, fadeAt: NOW - 1000 + EXEC_VANISH_AT });
    expect(lastScene().camera).toMatchObject({ zoom: 1.1 });
    advance(EXEC_REVEAL_AT - 1000);
    expect(momentTitle(before.container, "execution")).toBe("마피아였어요");
    before.unmount();

    vi.setSystemTime(NOW);
    const after = mount(exec({ left: EXECUTION_MS - 5000 }));
    expect(momentTitle(after.container, "execution")).toBe("마피아였어요");
    after.unmount();

    const tail = mount(exec({ left: 300 }));
    expect(moment(tail.container, "execution")).toBeNull();
    expect(dimOf(tail.container)).not.toBe("verdict");
    expect(lastScene().camera).toMatchObject({ zoom: 1 });
  });

  it("막·줌·조명은 진입부터 꼬리 직전까지 이어지고, 꼬리에서 함께 걷힌다", () => {
    const m = enter();
    expect(dimOf(m.container)).toBe("verdict");
    expect(lastScene().camera).toMatchObject({ mode: "fixed", zoom: 1.1, zoomMs: 600 });
    expect(lastScene().pin).toEqual({ mode: "fixed", seat: 4, startAt: NOW, endAt: NOW + PIN_OFF_EXEC_AT });
    advance(PIN_OFF_EXEC_AT - 1);
    expect(dimOf(m.container)).toBe("verdict");
    advance(1);
    expect(dimOf(m.container)).not.toBe("verdict");
    expect(moment(m.container, "execution")).toBeNull();
    expect(lastScene().camera).toMatchObject({ mode: "fixed", zoom: 1, zoomMs: 600 });
  });

  it("처형된 본인·산 사람 누구나 같은 순간에 같은 막·카드·카메라를 본다", () => {
    const seen = [4, 0, 3].map((mySeat) => {
      vi.setSystemTime(NOW);
      rt.scenes.length = 0;
      const m = enter(exec({ mySeat }), cast({ mySeat }));
      const line: unknown[] = [];
      for (const ms of [0, EXEC_REVEAL_AT, PIN_OFF_EXEC_AT - EXEC_REVEAL_AT]) {
        advance(ms);
        line.push([dimOf(m.container), momentTitle(m.container, "execution"), lastScene().camera, lastScene().pin]);
      }
      m.unmount();
      return JSON.stringify(line);
    });
    expect(new Set(seen).size).toBe(1);
  });

  it("재즈 바: 처형되는 사람에게 시선을 두고, 처형된 본인은 원탁 중앙을 본다", () => {
    const m = enter({ ...exec(), map: "bar" });
    expect(lastScene().table).toMatchObject({ mode: "eye", focus: 4, executionFocus: true });
    m.show({ ...exec({ mySeat: 4 }), map: "bar" });
    expect(lastScene().table).toMatchObject({ mode: "eye", centerTable: true });
    expect(lastScene().table?.focus).toBeUndefined();
  });

  it("누를 것·확인 창·유언 카드가 없고 채팅은 있다", () => {
    const m = enter();
    advance(EXEC_REVEAL_AT);
    expect(verdictBtns(m.container)).toEqual([]);
    expect(m.container.querySelector("[data-verdict-row], [data-confirm-sheet], [role=dialog], [data-will-reveal]")).toBeNull();
    expect(m.container.querySelector("[data-chat-panel]")).not.toBeNull();
  });

  it("8자 닉네임도 한 줄 요소에 그대로 담는다", () => {
    const nicknames = [...NAMES.slice(0, 4), "가나다라마바사아", ...NAMES.slice(5)];
    const m = enter(exec({ nicknames }), cast({ nicknames }));
    advance(EXEC_REVEAL_AT);
    expect(moment(m.container, "execution")!.querySelector(".mf-moment__sub")!.textContent).toBe("가나다라마바사아");
    expect(readFileSync("src/styles/phase-event.css", "utf8")).toMatch(/\.mf-phase-event__title \{[^}]*overflow-wrap:\s*anywhere/);
  });

  it("처형자가 없는 처형 단계(이상한 값)에는 막·줌·카드가 없다", () => {
    const m = enter(makeView({ phase: "execution", count: 8, candidate: 4 }));
    advance(EXEC_REVEAL_AT);
    expect(dimOf(m.container)).not.toBe("verdict");
    expect(moment(m.container, "execution")).toBeNull();
    expect(lastScene().camera).toMatchObject({ zoom: 1 });
  });

  it("움직임 줄이기: 줌 없이 막과 정체만 같은 시각에 나온다", () => {
    reduceMotion();
    const m = enter();
    expect(lastScene().camera).toMatchObject({ mode: "fixed", zoom: 1 });
    expect((lastScene().camera as { zoomMs?: number }).zoomMs).toBeUndefined();
    expect(dimOf(m.container)).toBe("verdict");
    advance(EXEC_REVEAL_AT);
    expect(momentTitle(m.container, "execution")).toBe("마피아였어요");
  });

  it("도중에 닫아도 남는 타이머가 없다", () => {
    const m = enter();
    advance(100);
    m.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("카드는 헤더와 아래 패널 사이에 앉고 장면 조작을 막지 않는다", () => {
    const { container } = mount(cast());
    expect((container.querySelector("main.mf-game") as HTMLElement).style.getPropertyValue("--mf-panel-h")).toMatch(/px$/);
    const css = readFileSync("src/styles/phase-event.css", "utf8");
    expect(css).toMatch(/\.mf-phase-event \{[^}]*pointer-events:\s*none/);
    expect(css).toMatch(/inset-block-end:[^;]*--mf-panel-h/);
    const dim = readFileSync("src/styles/game.css", "utf8").split("\n").find((l) => l.startsWith('.mf-game__dim[data-dim="verdict"]')) ?? "";
    expect(dim).toMatch(/opacity:\s*0\.35/);
    expect(dim).toMatch(/var\(--dur-med\)/);
  });
});
