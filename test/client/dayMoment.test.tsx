import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../helpers/singleLineErrors";
import { FLIP_LAST_AT, FLIP_RESULT_AT, flipTimes, PICK_COUNT_BEFORE, POINT_FOCUS_AT, POINT_NAME_AT } from "../../shared/game/beats";
import { EXEC_HUSH_AT, EXEC_REVEAL_AT, EXECUTION_MS, PIN_OFF_EXEC_AT, POINT_REVEAL_MS, VERDICT_REVEAL_MS, VERDICT_SPARED_MS } from "../../shared/game/phases";
import type { ClientMessage, RoomView } from "../../shared/protocol";
import { DayGlow, DayMoment } from "../../src/components/DayMoment";
import { useDayScene } from "../../src/net/useDayScene";

// 낮의 긴장 박자(결정 0130) 부품: 서버 마감에서 거꾸로 센 박자마다 무엇이 보이고, 공개 전에는 무엇이 없는지.
// 화면 전체(이름표·카메라·막)와 이어지는 부분은 nominationScreen·verdictScreen 시험이 본다.

const NOW = 1_700_000_000_000;
const NAMES = ["민수", "영희", "서준", "지아", "도윤"];

interface Opts {
  phase: "nomination" | "defense" | "verdict" | "execution";
  left: number;
  day: Partial<NonNullable<RoomView["day"]>>;
  mySeat?: number;
  dead?: number[];
  me?: Partial<RoomView["me"]>;
}

const makeView = ({ phase, left, day, mySeat = 0, dead = [], me = {} }: Opts): RoomView => ({
  code: "000042",
  phase,
  phaseEndsAt: Date.now() + left,
  phaseDurationMs: left,
  serverNow: Date.now(),
  minPlayers: 4,
  maxPlayers: 8,
  players: NAMES.map((nickname, seat) => ({ seat, nickname, connected: true, isHost: seat === 0, ...(dead.includes(seat) ? { alive: false } : {}) })),
  me: { seat: mySeat, isHost: mySeat === 0, chat: dead.includes(mySeat) ? "ghost" : "all", ...me },
  day: { n: 1, roles: [], ...day },
});

const pick = (left: number, count = 0, extra: Partial<Opts> = {}) => makeView({ phase: "nomination", left, day: { picked: { count, total: 5 } }, ...extra });
const pointed = (points: Array<[number, number]>, left = POINT_REVEAL_MS) =>
  makeView({ phase: "nomination", left, day: { points: points.map(([seat, target]) => ({ seat, target })) } });
const cast = (extra: Partial<Opts> = {}, voted: number[] = []) => makeView({ phase: "verdict", left: 6000, day: { candidate: 3, voted }, ...extra });
const flip = (yes: number, no: number, late = 0) => {
  const passed = yes > no;
  return makeView({ phase: "verdict", left: (passed ? VERDICT_REVEAL_MS : VERDICT_SPARED_MS) - late, day: { candidate: 3, verdictCount: { yes, no, passed } } });
};
const fate = (mafia: boolean, late = 0) => makeView({ phase: "execution", left: EXECUTION_MS - late, day: { candidate: 3, execution: { seat: 3, mafia } }, dead: [3] });

interface HarnessProps {
  view: RoomView;
  offset?: number;
  send?: (m: ClientMessage) => boolean;
  canSend?: boolean;
  rejected?: number;
  call?: boolean;
  onCallUsed?: () => void;
}
function Harness({ view, offset = 0, send = () => true, canSend = true, rejected = 0, call = false, onCallUsed = () => {} }: HarnessProps) {
  return <DayMoment view={view} scene={useDayScene(view, offset)} send={send} canSend={canSend} rejected={rejected} call={call} onCallUsed={onCallUsed} />;
}

const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const kind = (c: ParentNode) => c.querySelector("[data-phase-event]")?.getAttribute("data-phase-event") ?? null;
const title = (c: ParentNode) => c.querySelector("h2")?.textContent ?? null;
const num = (c: ParentNode) => c.querySelector("[data-moment-count]")?.textContent ?? null;
const flips = (c: ParentNode) => [...c.querySelectorAll("[data-flip]")].map((el) => el.getAttribute("data-flip"));
const pressed = (c: ParentNode) => [...c.querySelectorAll('[data-verdict][aria-pressed="true"]')].map((el) => el.getAttribute("data-verdict"));
const button = (c: ParentNode, v: "yes" | "no") => c.querySelector<HTMLButtonElement>(`[data-verdict="${v}"]`)!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("동시 지목 고르기", () => {
  it("마감 앞에서 셋·둘·하나를 센다. 그 전에는 고른 사람 점만 있다", () => {
    const { container } = render(<Harness view={pick(7000, 2)} />);
    expect(kind(container)).toBe("point-pick");
    expect(num(container)).toBeNull();
    expect(container.querySelector("[role=img]")?.getAttribute("aria-label")).toBe("고른 사람 2 / 5");
    let from = 7000;
    for (const [i, before] of PICK_COUNT_BEFORE.entries()) {
      advance(from - before);
      from = before;
      expect(num(container)).toBe(String(3 - i));
    }
  });

  it("누가 누구를 골랐는지는 내 화면에도 카드에도 없다", () => {
    const { container } = render(<Harness view={pick(7000, 4, { me: { point: 2 } })} />);
    for (const name of NAMES) expect(container.textContent).not.toContain(name);
    expect(container.querySelector("button")).toBeNull();
  });
});

describe("동시 지목 공개", () => {
  it("먼저 장면만 보이고, 이름이 나올 박자에 가장 많이 지목된 사람과 수가 뜬다", () => {
    const { container } = render(<Harness view={pointed([[0, 3], [1, 3], [2, 3], [4, 1]])} />);
    expect(kind(container)).toBeNull();
    advance(POINT_FOCUS_AT);
    expect(kind(container)).toBeNull();
    advance(POINT_NAME_AT - POINT_FOCUS_AT);
    expect(kind(container)).toBe("point-result");
    expect(title(container)).toBe("지아");
    expect(container.querySelector("[data-point-votes]")?.textContent).toBe("3명이 지목했어요");
  });

  it("동률이면 손가락이 갈렸다고, 아무도 안 골랐으면 아무도 가리키지 않았다고 말한다", () => {
    const split = render(<Harness view={pointed([[0, 3], [1, 2]])} />);
    advance(POINT_NAME_AT);
    expect(title(split.container)).toBe("의견이 갈렸어요");
    expect(split.container.querySelector("[data-point-votes]")).toBeNull();
    split.unmount();
    const none = render(<Harness view={pointed([])} />);
    advance(POINT_NAME_AT);
    expect(title(none.container)).toBe("아무도 지목하지 않았어요");
  });
});

describe("최후 변론", () => {
  it("카드를 띄우지 않는다 — 말하는 사람과 장면이 주인공이다", () => {
    const { container } = render(<Harness view={makeView({ phase: "defense", left: 10_000, day: { candidate: 3 } })} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("생사 투표 던지기", () => {
  it("변론자와 탈락자에게는 버튼이 없고 산 사람에게만 둘이 있다", () => {
    for (const [mySeat, dead, buttons] of [[0, [], 2], [3, [], 0], [4, [4], 0]] as Array<[number, number[], number]>) {
      const { container, unmount } = render(<Harness view={cast({ mySeat, dead })} />);
      expect(container.querySelectorAll("button").length, `seat ${mySeat}`).toBe(buttons);
      expect(container.querySelector("section")?.getAttribute("role")).toBe(buttons > 0 ? "group" : "status");
      unmount();
    }
  });

  it("던진 사람 수만 있고 방향도 이름도 없다. 변론자는 세지 않는다", () => {
    const { container } = render(<Harness view={cast({}, [1, 4])} />);
    expect(container.querySelector("[role=img]")?.getAttribute("aria-label")).toBe("던진 사람 2 / 4");
    expect(container.textContent).not.toMatch(/민수|영희|서준|도윤/);
    expect(pressed(container)).toEqual([]);
    expect(flips(container)).toEqual([]);
  });

  it("고른 뒤 바꿀 수 있고, 누르면 빛남을 끈다", () => {
    const send = vi.fn(() => true);
    const onCallUsed = vi.fn();
    const { container } = render(<Harness view={cast()} send={send} call onCallUsed={onCallUsed} />);
    expect(container.querySelector("[data-call]")).not.toBeNull();
    fireEvent.click(button(container, "yes"));
    expect(pressed(container)).toEqual(["yes"]);
    fireEvent.click(button(container, "no"));
    expect(pressed(container)).toEqual(["no"]);
    expect(send.mock.calls).toEqual([[{ t: "verdict", agree: true }], [{ t: "verdict", agree: false }]]);
    expect(onCallUsed).toHaveBeenCalled();
  });

  it("보내지 못한 표는 눌린 것처럼 보이지 않는다", () => {
    const onCallUsed = vi.fn();
    const { container } = render(<Harness view={cast()} send={() => false} onCallUsed={onCallUsed} />);
    fireEvent.click(button(container, "yes"));
    expect(pressed(container)).toEqual([]);
    expect(onCallUsed).not.toHaveBeenCalled();
  });

  it("거절되면 서버가 아는 표로 되돌린다. 던진 적이 없으면 빈 상태다", () => {
    const voted = cast({ me: { verdictVote: false } }, [0]);
    const a = render(<Harness view={voted} />);
    fireEvent.click(button(a.container, "yes"));
    a.rerender(<Harness view={voted} rejected={1} />);
    expect(pressed(a.container)).toEqual(["no"]);
    a.unmount();
    const fresh = cast();
    const b = render(<Harness view={fresh} />);
    fireEvent.click(button(b.container, "yes"));
    b.rerender(<Harness view={fresh} rejected={1} />);
    expect(pressed(b.container)).toEqual([]);
  });
});

describe("생사 투표 공개", () => {
  it("뒤집힐 시각마다 한 장씩 열리고, 덮인 표가 어느 쪽인지는 화면에 없다", () => {
    const { container } = render(<Harness view={flip(3, 1)} />);
    const times = flipTimes({ yes: 3, no: 1, passed: true });
    let at = 0;
    for (const [i, t] of times.entries()) {
      advance(t - at);
      at = t;
      expect(flips(container).filter((f) => f !== "covered")).toHaveLength(i + 1);
      expect(flips(container)).toHaveLength(4);
      for (const el of container.querySelectorAll('[data-flip="covered"]')) expect(el.className).toBe("mf-moment__card");
      if (t < FLIP_RESULT_AT) expect(title(container)).toBe("지아");
    }
    advance(FLIP_RESULT_AT - at);
    expect(title(container)).toBe("처형");
  });

  it("한 표 차이면 마지막 표 앞에서 멈추고, 아니면 멈추지 않는다", () => {
    const close = render(<Harness view={flip(2, 2)} />);
    advance(FLIP_LAST_AT);
    expect(title(close.container)).toBe("마지막 한 표");
    advance(FLIP_RESULT_AT - FLIP_LAST_AT);
    expect(title(close.container)).toBe("살아남았어요");
    expect(close.container.textContent).toContain("정체는 끝까지 비밀이에요");
    close.unmount();
    const wide = render(<Harness view={flip(4, 0)} />);
    advance(FLIP_LAST_AT);
    expect(title(wide.container)).toBe("지아");
  });

  it("아무도 던지지 않았어도 결과까지 간다", () => {
    const { container } = render(<Harness view={flip(0, 0)} />);
    expect(flips(container)).toEqual([]);
    advance(FLIP_RESULT_AT);
    expect(title(container)).toBe("살아남았어요");
  });
});

describe("정체 공개", () => {
  it("열리기 전까지는 아무것도 그리지 않고, 열리면 마피아 여부만 말하며, 끝나면 걷힌다", () => {
    for (const [mafia, text] of [[true, "마피아였어요"], [false, "마피아가 아니었어요"]] as const) {
      const { container, unmount } = render(<Harness view={fate(mafia)} />);
      expect(container.innerHTML).toBe("");
      advance(EXEC_HUSH_AT);
      expect(container.innerHTML).toBe("");
      advance(EXEC_REVEAL_AT - EXEC_HUSH_AT - 1);
      expect(container.innerHTML).toBe("");
      advance(1);
      expect(title(container)).toBe(text);
      expect(container.querySelector("p")?.textContent).toBe("지아");
      advance(PIN_OFF_EXEC_AT - EXEC_REVEAL_AT);
      expect(container.innerHTML).toBe("");
      unmount();
    }
  });
});

describe("박자 시계", () => {
  it("도중에 들어온 사람도 지금 박자부터 이어서 본다", () => {
    const early = render(<Harness view={fate(true, 1000)} />);
    expect(early.container.innerHTML).toBe("");
    advance(EXEC_REVEAL_AT - 1000);
    expect(title(early.container)).toBe("마피아였어요");
    early.unmount();
    expect(title(render(<Harness view={fate(true, EXEC_REVEAL_AT + 500)} />).container)).toBe("마피아였어요");
    cleanup();
    expect(title(render(<Harness view={flip(3, 1, FLIP_RESULT_AT)} />).container)).toBe("처형");
    cleanup();
    expect(num(render(<Harness view={pick(1000)} />).container)).toBe("2");
  });

  it("내 기기 시계가 틀려도 서버 시각으로 센다", () => {
    const view = fate(true);
    const { container } = render(<Harness view={{ ...view, phaseEndsAt: view.phaseEndsAt! + 60_000 }} offset={60_000} />);
    advance(EXEC_REVEAL_AT - 1);
    expect(container.innerHTML).toBe("");
    advance(1);
    expect(title(container)).toBe("마피아였어요");
  });

  it("화면을 껐다 켜 타이머가 밀렸어도 돌아온 순간의 박자로 맞춘다", () => {
    const { container } = render(<Harness view={fate(true)} />);
    vi.setSystemTime(NOW + EXEC_REVEAL_AT + 1000);
    expect(container.innerHTML).toBe("");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(title(container)).toBe("마피아였어요");
  });

  it("닫으면 남는 타이머가 없다", () => {
    for (const view of [pick(7000), pointed([[0, 1]]), cast(), flip(2, 2), fate(false)]) {
      const { unmount } = render(<Harness view={view} />);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it("움직임 줄이기에서는 숫자·카드·표 뒤집기의 움직임만 끈다", () => {
    const css = readFileSync("src/styles/day-moment.css", "utf8");
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    for (const cls of [".mf-moment .mf-phase-event__card", ".mf-moment__count", ".mf-moment__card"]) expect(reduced).toContain(cls);
    expect(reduced).toMatch(/animation:\s*none/);
    expect(reduced).not.toMatch(/display:\s*none|visibility/);
  });
});

describe("장면 위의 빛 — DayGlow", () => {
  const glow = (scene: Parameters<typeof DayGlow>[0]["scene"]) => render(<DayGlow scene={scene} />).container;
  it("밤의 발걸음마다 가장자리가 한 번씩 조여 들고 정적에서 닫힌다", () => {
    const { container, rerender } = render(<DayGlow scene={{ stage: "steps", step: 1, hush: false }} />);
    const first = container.querySelector("[data-moment-step]");
    expect(first?.getAttribute("data-moment-step")).toBe("1");
    rerender(<DayGlow scene={{ stage: "steps", step: 2, hush: false }} />);
    expect(container.querySelector("[data-moment-step]")).not.toBe(first); // 새로 걸려야 다시 움직인다
    rerender(<DayGlow scene={{ stage: "steps", step: 4, hush: true }} />);
    expect(container.querySelector("[data-moment-step]")).toBeNull();
    expect(container.querySelector("[data-close-in]")?.getAttribute("data-close-in")).toBe("2");
  });
  it("아무도 당하지 않은 아침에는 붉은 번쩍임이 없다", () => {
    expect(glow({ stage: "dawn", victim: false }).querySelector("[data-moment-flash]")).toBeNull();
  });
});
