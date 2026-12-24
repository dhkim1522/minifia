// 낮 처형 화면 연출 순수 모듈 시험 — DAY-04·05·06, 결정 0060·0130, 08-UI-SPEC.
// 서버 view 두 개의 공개 정보 차이에서만 채팅 줄·위 알림·결과 알림·연출 이벤트가 나온다.
// 실패 출력은 한 줄이어야 해서(TAP) 비교는 가능한 한 JSON 문자열로 한다.
import { describe, expect, it } from "vitest";
import type { DayView, PhaseId, PublicPlayer, RoomView, ShowdownView } from "../../shared/protocol";
import { ANSWER_REVEAL_MS, EXEC_HUSH_AT, EXEC_REVEAL_AT, EXEC_TAIL_MS, EXEC_VANISH_AT, EXECUTION_MS, NO_EXECUTION_MS, PIN_OFF_EXEC_AT } from "../../shared/game/phases";
import {
  ANNOUNCE_DAY_MS,
  ANNOUNCE_MORNING_AT,
  ANNOUNCE_MORNING_MS,
  ANNOUNCE_NIGHT_MS,
  ANNOUNCE_NOEXEC_MS,
  ANNOUNCE_POLICE_AT,
  ANNOUNCE_POLICE_MS,
  ANNOUNCE_VICTIM_AT,
  ANNOUNCE_VICTIM_MS,
  answerStillOf,
  DAY_COPY,
  dayEvents,
  EXECUTION_DUST_MS,
  EXECUTION_COLLAPSE_MS,
  headerFor,
  POLICE_CARD_AT,
  pointsTally,
  policeResultOf,
} from "../../src/game/dayView";
import type { DayEvents } from "../../src/game/dayView";

// TAP 의 YAML 진단이 깨지지 않도록 따옴표 없는 한 줄 문자열로 만들어 비교한다.
const flat = (value: unknown): string => JSON.stringify(value).replaceAll('"', "");
const same = (actual: unknown, expected: unknown) => expect(flat(actual)).toBe(flat(expected));

const NAMES = ["서연", "민준", "도윤", "지호", "하윤"];

const pl = (seat: number, nickname: string, alive = true): PublicPlayer => ({
  seat,
  nickname,
  connected: true,
  isHost: seat === 0,
  ...(alive ? {} : { alive: false }),
});

interface ViewOpts {
  players?: PublicPlayer[];
  day?: Partial<DayView>;
  mySeat?: number;
}

/** 다섯 명(서연·민준·도윤·지호·하윤, seat 0~4)이 앉은 낮 view. day 는 n=1 에 덮어쓴다. */
function viewOf(phase: PhaseId, opts: ViewOpts = {}): RoomView {
  return {
    code: "0042",
    phase,
    phaseEndsAt: null,
    phaseDurationMs: null,
    serverNow: 0,
    minPlayers: 4,
    maxPlayers: 8,
    players: opts.players ?? NAMES.map((name, seat) => pl(seat, name)),
    me: { seat: opts.mySeat ?? 0, isHost: false },
    day: { n: 1, roles: [], ...opts.day },
  };
}

/** 지목 단계 view — pairs 는 [누가, 누구를]. */
const nominationOf = (pairs: [number, number][], opts: ViewOpts = {}): RoomView =>
  viewOf("nomination", { ...opts, day: { points: pairs.map(([seat, target]) => ({ seat, target })), ...opts.day } });

describe("pointsTally — 지목 집계(공개 정보만)", () => {
  it("3명 표가 2명에게 2:1 이면 많은 쪽이 선두", () => {
    const tally = pointsTally(nominationOf([[1, 2], [3, 2], [4, 0]]));
    same(tally.counts, { 0: 1, 2: 2 });
    expect(tally.leader).toBe(2);
  });

  it("2:2 동점이면 선두가 없다", () => {
    const tally = pointsTally(nominationOf([[1, 2], [3, 2], [4, 0], [2, 0]]));
    same(tally.counts, { 0: 2, 2: 2 });
    expect(tally.leader).toBeUndefined();
  });

  it("0표면 비어 있고 선두가 없다", () => {
    const tally = pointsTally(nominationOf([]));
    same(tally.counts, {});
    expect(tally.leader).toBeUndefined();
  });

  it("지목 단계가 아닌 view 의 points 는 읽지 않는다", () => {
    const stale = viewOf("defense", { day: { points: [{ seat: 1, target: 2 }] } });
    same(pointsTally(stale).counts, {});
  });
});

describe("dayEvents — 동시 지목 (결정 0130-2)", () => {
  it("고르기 → 공개: 누가 누구를 가리켰는지 채팅 줄·큰 글·연출로 남지 않는다", () => {
    const events = dayEvents(pickingOf(4), nominationOf([[0, 3], [1, 3], [2, 1]]));
    same([events.lines, events.announces, events.fx], [[], [], []]);
  });

  it("고른 사람 수가 늘어도, 토론에서 지목으로 들어와도 줄이 없다", () => {
    same(dayEvents(pickingOf(1), pickingOf(2)).lines, []);
    same(dayEvents(viewOf("discussion"), pickingOf(0)).lines, []);
  });

  it("이전 view 가 없으면(첫 스냅샷·재접속)·reset 이면 이벤트가 없다", () => {
    const events = dayEvents(null, nominationOf([[1, 2]]));
    same([events.lines, events.announces, events.fx], [[], [], []]);
    same(dayEvents(pickingOf(2), nominationOf([[1, 2], [3, 2]]), { reset: true }).lines, []);
  });
});

// ---- 단계 진입 이벤트 (DAY-05·06, 결정 0060-5) ----
const ROLE_WORDS = ["마피아", "시민", "경찰", "의사"];
const text = (e: DayEvents): string => JSON.stringify([e.lines, e.announces, e.fx]);

const defenseView = (extra: ViewOpts = {}) =>
  viewOf("defense", { ...extra, day: { candidate: 3, ...extra.day } });
const verdictView = (extra: ViewOpts = {}) =>
  viewOf("verdict", { ...extra, day: { candidate: 3, ...extra.day } });
/** 처형 단계: 처형자 seat 3 과 마피아였는지. */
const executionView = (mafia = false, extra: ViewOpts = {}) =>
  viewOf("execution", { ...extra, day: { candidate: 3, execution: { seat: 3, mafia }, ...extra.day } });
/** 고르는 중인 지목 view: 몇 명이 골랐는지만 있다 */
const pickingOf = (count: number, opts: ViewOpts = {}) => viewOf("nomination", { ...opts, day: { picked: { count, total: 5 }, ...opts.day } });

describe("dayEvents — 단계 진입 줄 (DAY-05·06)", () => {
  it("지목 → 최후 변론 → 생사 투표: 시작 줄도 알림도 없다 — 장면과 띠가 말한다", () => {
    for (const [a, b] of [[nominationOf([[0, 3], [1, 3]]), defenseView()], [defenseView(), verdictView()]] as const) {
      const events = dayEvents(a, b);
      same([events.lines, events.announces, events.fx], [[], [], []]);
    }
  });

  it("던지기 → 표 공개: 결과 큰 글은 화면 박자가 말하므로 줄도 알림도 없다", () => {
    const events = dayEvents(verdictView({ day: { voted: [0, 1] } }), verdictView({ day: { verdictCount: { yes: 3, no: 1, passed: true } } }));
    same([events.lines, events.announces, events.fx], [[], [], []]);
  });

  it("낮 시작(U-5 띠가 대신 말한다): 채팅에 '{N}라운드' 구분선이 있고 별도 결과 알림은 없다", () => {
    const events = dayEvents(viewOf("morning", { day: { n: 1 } }), viewOf("dayAnnounce", { day: { n: 2 } }));
    same(events.lines, [{ kind: "system", text: "2라운드" }]);
    same(events.announces, []);
  });

  it("낮 시작 → 낮 토론, 아침·로비로 갈 때는 줄이 없다", () => {
    same(dayEvents(viewOf("dayAnnounce"), viewOf("discussion")).lines, []);
    same(dayEvents(viewOf("morning"), viewOf("lobby")).lines, []);
  });
});

describe("dayEvents — 처형·처형 없음 (DAY-06, 22-12 P22-13)", () => {
  it("생사 투표 → 처형: 정체가 열리는 순간에 채팅 한 줄, 사라지는 순간에 먼지. 큰 글은 화면 박자의 몫이다", () => {
    for (const [mafia, text] of [[true, "지호 님 처형 · 마피아였다"], [false, "지호 님 처형 · 마피아가 아니었다"]] as const) {
      const events = dayEvents(verdictView(), executionView(mafia));
      same(events.lines, [{ kind: "hot", text, at: EXEC_REVEAL_AT }]);
      same(events.announces, []);
      same(events.fx, [{ kind: "executionDust", seat: 3, at: EXEC_VANISH_AT }]);
    }
  });

  it("처형자(day.execution)가 없는 처형 view 는 이벤트가 없다", () => {
    const events = dayEvents(verdictView(), viewOf("execution", { day: { candidate: 3 } }));
    same([events.lines, events.announces, events.fx], [[], [], []]);
  });

  it("지목 → 밤(동률·0표, U-5): 즉시 system '처형 없음' 줄과 1.4초 알림 하나만 — 뒤이은 '밤이 되었습니다' 는 없다", () => {
    for (const reason of ["tie", "noVotes"] as const) {
      const events = dayEvents(nominationOf([[0, 1], [1, 0]]), viewOf("night", { day: { noExecution: { reason } } }));
      same(events.lines, [{ kind: "system", text: "처형 없음" }]);
      same(events.announces, [{ text: "처형 없음", at: 0, ms: 1400 }]);
      same(events.fx, []);
    }
  });

  it("처형 → 밤(U-5): 처형이 이미 알렸으므로 줄도 알림도 없다(띠가 '밤이 되었습니다' 를 말한다)", () => {
    const events = dayEvents(executionView(), viewOf("night", { day: { candidate: 3 } }));
    same(events.lines, []);
    same(events.announces, []);
    expect(ANNOUNCE_NIGHT_MS).toBe(1600); // 상수는 지우지 않는다
  });

  it("첫 스냅샷·reset 인 밤은 알림이 없다", () => {
    same(dayEvents(null, viewOf("night")).announces, []);
    same(dayEvents(executionView(), viewOf("night"), { reset: true }).announces, []);
  });

  it("첫 스냅샷이 처형 단계면 줄·알림·연출이 없다", () => {
    const events = dayEvents(null, executionView());
    same([events.lines, events.announces, events.fx], [[], [], []]);
  });

  it("reset 인 처형 스냅샷도 이벤트가 없다", () => {
    const events = dayEvents(verdictView(), executionView(), { reset: true });
    same([events.lines, events.announces, events.fx], [[], [], []]);
  });
});

describe("dayEvents — 공개 정보만 (T-08-22)", () => {
  const withPrivate = (v: RoomView): RoomView =>
    ({
      ...v,
      me: { ...v.me, verdictVote: true, endDiscussion: true, voteAgree: true },
      spectate: { seats: [] },
    }) as unknown as RoomView;

  it("개인 값(me.verdictVote·endDiscussion)과 spectate 를 넣어도 결과가 같다", () => {
    const pairs: [RoomView, RoomView][] = [
      [viewOf("discussion"), nominationOf([[1, 2]])],
      [nominationOf([[1, 2]]), nominationOf([[1, 2], [3, 2], [4, 2]])],
      [nominationOf([]), defenseView()],
      [defenseView(), verdictView()],
      [verdictView(), executionView()],
    ];
    for (const [a, b] of pairs) {
      const plain = dayEvents(a, b);
      const priv = dayEvents(withPrivate(a), withPrivate(b));
      expect(text(priv)).toBe(text(plain));
    }
  });

  it("처형 전에는 역할 단어가 없고, 처형 줄도 마피아였는지만 말한다", () => {
    const pairs: [RoomView | null, RoomView][] = [
      [viewOf("morning"), viewOf("dayAnnounce")],
      [viewOf("dayAnnounce"), viewOf("discussion")],
      [viewOf("discussion"), pickingOf(0)],
      [pickingOf(5), nominationOf([[1, 2], [3, 2], [4, 2]])],
      [nominationOf([[1, 3]]), defenseView()],
      [defenseView(), verdictView()],
      [verdictView(), viewOf("night", { day: { noExecution: { reason: "rejected" } } })],
      [nominationOf([]), viewOf("night", { day: { noExecution: { reason: "tie" } } })],
    ];
    for (const [a, b] of pairs) {
      const out = text(dayEvents(a, b));
      for (const word of ROLE_WORDS) expect(out.includes(word)).toBe(false);
    }
    for (const mafia of [true, false]) {
      const out = text(dayEvents(verdictView(), executionView(mafia)));
      for (const word of ["시민", "경찰", "의사"]) expect(out.includes(word)).toBe(false);
    }
  });
});

describe("dayEvents — 마피아 확정 hot 줄 (NIGHT-08, E2 #16)", () => {
  const nightOf = (over: { role?: "mafia" | "police"; nightSure?: number } = {}): RoomView => {
    const v = viewOf("night");
    return { ...v, me: { ...v.me, role: over.role ?? "mafia", ...(over.nightSure !== undefined ? { nightSure: over.nightSure } : {}) } };
  };
  const HOT = { kind: "hot", text: "도윤 · 확정", scope: "mafia", icon: "target" };

  it("직전 view 에 확정이 없고 지금 있으면 마피아 채널 hot 줄 한 건", () => {
    expect(dayEvents(nightOf(), nightOf({ nightSure: 2 })).lines).toEqual([HOT]);
  });

  it("확정 대상이 바뀌면 새 대상으로 한 번 더 남는다", () => {
    const lines = dayEvents(nightOf({ nightSure: 2 }), nightOf({ nightSure: 3 })).lines;
    expect(lines).toEqual([{ ...HOT, text: "지호 · 확정" }]);
  });

  it("둘 다 같은 확정이면 줄이 없고, 확정이 깨져도 줄이 없다", () => {
    expect(dayEvents(nightOf({ nightSure: 2 }), nightOf({ nightSure: 2 })).lines).toEqual([]);
    expect(dayEvents(nightOf({ nightSure: 2 }), nightOf()).lines).toEqual([]);
  });

  it("첫 스냅샷(reset·prev 없음)에는 줄이 없다", () => {
    expect(dayEvents(nightOf(), nightOf({ nightSure: 2 }), { reset: true }).lines).toEqual([]);
    expect(dayEvents(null, nightOf({ nightSure: 2 })).lines).toEqual([]);
  });

  it("마피아가 아닌 view 에는 nightSure 가 섞여 와도 줄이 없다", () => {
    expect(dayEvents(nightOf({ role: "police" }), nightOf({ role: "police", nightSure: 2 })).lines).toEqual([]);
  });
});

describe("처형 시간표 (결정 0130-5)", () => {
  it("상수 값: 처형 없음 1.4초, 낮 2초, 몸이 걷히는 1.45초·먼지가 끝나는 2.4초", () => {
    same([ANNOUNCE_NOEXEC_MS, ANNOUNCE_DAY_MS, EXECUTION_COLLAPSE_MS, EXECUTION_DUST_MS], [1400, 2000, 1450, 2400]);
  });

  it("정적 → 정체 공개 → 사라짐 → 핀 끔 → 단계 끝 순서다", () => {
    const order = [EXEC_HUSH_AT, EXEC_REVEAL_AT, EXEC_VANISH_AT, PIN_OFF_EXEC_AT, EXECUTION_MS];
    same(order, [...order].sort((a, b) => a - b));
    expect(EXECUTION_MS - PIN_OFF_EXEC_AT).toBe(EXEC_TAIL_MS);
  });

  it("몸은 단계 안에서 다 걷히고, 먼지보다 먼저 사라진다", () => {
    expect(EXEC_VANISH_AT + EXECUTION_COLLAPSE_MS).toBeLessThanOrEqual(EXECUTION_MS);
    expect(EXECUTION_COLLAPSE_MS).toBeLessThan(EXECUTION_DUST_MS);
  });
});

describe("headerFor — 단계표의 제목·안내 (UI-SPEC)", () => {
  const ghostPlayers = NAMES.map((name, seat) => pl(seat, name, seat !== 0));
  const hdr = (v: RoomView) => headerFor(v);

  it("낮 시작·낮 토론", () => {
    same(hdr(viewOf("dayAnnounce")), { title: "토론" });
    same(hdr(viewOf("discussion")), { title: "토론", hint: "이야기하며 마피아를 찾아요" });
  });

  it("지목: 고르는 동안도 공개도 제목 '지목'뿐이다", () => {
    same(hdr(pickingOf(2)), { title: "지목" });
    same(hdr(nominationOf([[0, 1]])), { title: "지목" });
  });

  it("지목 안내는 역할·spectate 를 읽지 않는다", () => {
    const base = pickingOf(1);
    const priv = { ...base, me: { ...base.me, role: "mafia" }, spectate: { seats: [] } } as unknown as RoomView;
    same(hdr(priv), hdr(base));
  });

  it("최후 변론: 제목뿐이고 변론자 시점이든 남의 시점이든 같다", () => {
    same(hdr(defenseView()), { title: "최후 변론" });
    same(hdr(defenseView({ mySeat: 3 })), { title: "최후 변론" });
    same(hdr(viewOf("defense")), { title: "최후 변론" });
  });

  it("생사 투표: 제목뿐이고 변론자 시점이든 남의 시점이든 같다", () => {
    same(hdr(verdictView()), { title: "생사 투표" });
    same(hdr(verdictView({ mySeat: 3 })), { title: "생사 투표" });
  });

  it("처형·아침은 제목만, 역할이 없는 산 사람의 밤은 시민 안내", () => {
    same(hdr(executionView()), { title: "처형" });
    same(hdr(viewOf("morning")), { title: "결과 발표" });
    same(hdr(viewOf("night")), { title: "비공개 행동", hint: "가장 의심되는 사람을 골라요" });
  });

  it("유령은 같은 제목에 '모두의 직업이 보여요'(밤은 '모두의 직업과 비공개 행동이 보여요')", () => {
    const g = { players: ghostPlayers, mySeat: 0 };
    same(hdr(viewOf("discussion", g)), { title: "토론", hint: "모두의 직업이 보여요" });
    same(hdr(nominationOf([], g)), { title: "지목", hint: "모두의 직업이 보여요" });
    same(hdr(defenseView(g)), { title: "최후 변론", hint: "모두의 직업이 보여요" });
    same(hdr(verdictView(g)), { title: "생사 투표", hint: "모두의 직업이 보여요" });
    same(hdr(executionView(false, g)), { title: "처형", hint: "모두의 직업이 보여요" });
    same(hdr(viewOf("morning", g)), { title: "결과 발표", hint: "모두의 직업이 보여요" });
    same(hdr(viewOf("night", g)), { title: "비공개 행동", hint: "모두의 직업과 비공개 행동이 보여요" });
  });

  it("밤 안내는 역할마다 한 줄: 마피아 '대상에게 다가가요', 경찰 '조사할 사람을 골라요', 의사 '지킬 사람을 골라요', 시민 '가장 의심되는 사람을 골라요'", () => {
    const night = (role: "mafia" | "police" | "doctor" | "citizen"): RoomView => ({ ...viewOf("night"), me: { seat: 0, isHost: false, role } });
    same(hdr(night("mafia")), { title: "비공개 행동", hint: "대상에게 다가가요" });
    same(hdr(night("police")), { title: "비공개 행동", hint: "조사할 사람을 골라요" });
    same(hdr(night("doctor")), { title: "비공개 행동", hint: "지킬 사람을 골라요" });
    same(hdr(night("citizen")), { title: "비공개 행동", hint: "가장 의심되는 사람을 골라요" });
    const ghost = { ...viewOf("night", { players: ghostPlayers, mySeat: 0 }), me: { seat: 0, isHost: false, role: "mafia" as const } };
    same(hdr(ghost), { title: "비공개 행동", hint: "모두의 직업과 비공개 행동이 보여요" });
  });

  it("낮 틀이 아닌 단계는 빈 제목", () => {
    same(hdr(viewOf("lobby")), { title: "" });
  });

  it("모든 제목·안내의 끝에 마침표·느낌표가 없다", () => {
    const g = { players: ghostPlayers, mySeat: 0 };
    const views = [
      viewOf("dayAnnounce"), viewOf("discussion"), nominationOf([]), defenseView(), defenseView({ mySeat: 3 }),
      verdictView(), verdictView({ mySeat: 3 }), executionView(), viewOf("morning"), viewOf("night"),
      viewOf("discussion", g), viewOf("night", g), defenseView(g), verdictView(g),
    ];
    for (const v of views) {
      const h = headerFor(v);
      for (const t of [h.title, h.hint ?? ""]) expect(/[.!]$/.test(t)).toBe(false);
    }
  });
});

// ---- 09-18: 아침 알림 (MORN-03, UI-SPEC 아침) ----
describe("dayEvents — 아침 알림 (MORN-03)", () => {
  const nightView = (): RoomView => viewOf("night", { mySeat: 1 });
  const morningView = (morning: DayView["morning"], opts: ViewOpts = {}): RoomView =>
    viewOf("morning", { mySeat: 1, ...opts, day: { morning, ...opts.day } });

  it("상수 값: 0.4초에 시작해 2.4초", () => {
    same([ANNOUNCE_MORNING_AT, ANNOUNCE_MORNING_MS], [400, 2400]);
  });

  it("밤 → 아침(피해자 3): 0.4초 target 알림 '지호 님이 탈락했어요' 2.4초, 같은 문장의 hot 줄(범위 all) 0.4초", () => {
    const events = dayEvents(nightView(), morningView({ eliminated: 3 }));
    same(events.announces, [{ text: "지호 님이 탈락했어요", icon: "target", at: 400, ms: 2400 }]);
    same(events.lines, [{ kind: "hot", text: "지호 님이 탈락했어요", at: 400 }]);
    expect(events.lines[0]?.scope).toBeUndefined();
  });

  it("밤 → 아침(saved): heal 알림 '누군가를 지켜냈어요'. 누가 살아났는지 어디에도 없다", () => {
    const events = dayEvents(nightView(), morningView({ saved: true }));
    same(events.announces, [{ text: "누군가를 지켜냈어요", icon: "heal", at: 400, ms: 2400 }]);
    same(events.lines, [{ kind: "hot", text: "누군가를 지켜냈어요", at: 400 }]);
    for (const n of NAMES) expect(text(events).includes(n)).toBe(false);
  });

  it("밤 → 아침(아무 일 없음): 아이콘 없는 '아무 일도 없었습니다'", () => {
    const events = dayEvents(nightView(), morningView({}));
    same(events.announces, [{ text: "아무 일도 없었습니다", at: 400, ms: 2400 }]);
    expect("icon" in events.announces[0]!).toBe(false);
    same(events.lines, [{ kind: "hot", text: "아무 일도 없었습니다", at: 400 }]);
  });

  it("첫 스냅샷(prev 없음)·reset 은 알림도 줄도 없다 (MORN-03 재접속)", () => {
    const cur = morningView({ eliminated: 3 });
    same([dayEvents(null, cur).announces, dayEvents(null, cur).lines], [[], []]);
    same([dayEvents(nightView(), cur, { reset: true }).announces, dayEvents(nightView(), cur, { reset: true }).lines], [[], []]);
  });

  it("아침이 아닌 곳에서 아침으로 오는 경우(밤이 아닌 prev)는 아침 알림이 없다", () => {
    same(dayEvents(viewOf("lobby"), morningView({ eliminated: 3 })).announces, []);
  });
});

// ---- 09-18 Task 2: 피해자·경찰 순서 (NIGHT-11, E4 #26, E6 #35) ----
describe("dayEvents — 피해자 본인 '암살당했습니다' (NIGHT-11, 결정 0044-22)", () => {
  // 나(seat 1)가 밤에는 산 사람, 아침에는 탈락. 피해자 목록에서 seat 1 이 alive false.
  const alivePlayers = NAMES.map((n, seat) => pl(seat, n));
  const deadMe = NAMES.map((n, seat) => pl(seat, n, seat !== 1));
  const nightOfMe = (): RoomView => viewOf("night", { mySeat: 1, players: alivePlayers });
  const morningOfMe = (): RoomView => viewOf("morning", { mySeat: 1, players: deadMe, day: { morning: { eliminated: 1 } } });

  it("밤의 산 사람 → 아침의 탈락(같은 연결): 0.7초에 ghost 아이콘 '암살당했습니다' 2초 하나뿐이고 다른 알림이 없다", () => {
    const events = dayEvents(nightOfMe(), morningOfMe());
    same(events.announces, [{ text: "암살당했습니다", icon: "ghost", at: 700, ms: 2000 }]);
    same([ANNOUNCE_VICTIM_AT, ANNOUNCE_VICTIM_MS], [700, 2000]);
  });

  it("채팅 hot 줄은 다른 사람과 같은 '{닉네임} 님이 탈락했어요'(0.4초)다", () => {
    const events = dayEvents(nightOfMe(), morningOfMe());
    same(events.lines, [{ kind: "hot", text: "민준 님이 탈락했어요", at: 400 }]);
  });

  it("처형으로 이미 탈락한 유령 화면(밤에도 탈락)은 세 문장 중 하나를 받는다 (가정 A3)", () => {
    const ghostNight = viewOf("night", { mySeat: 1, players: deadMe });
    const ghostMorning = viewOf("morning", { mySeat: 1, players: deadMe, day: { morning: { eliminated: 3 } } });
    const events = dayEvents(ghostNight, ghostMorning);
    same(events.announces, [{ text: "지호 님이 탈락했어요", icon: "target", at: 400, ms: 2400 }]);
  });

  it("의사가 살린 사람(아침에도 산 사람) 화면은 다른 시민과 같은 '누군가를 지켜냈어요' 다 (T-09-41)", () => {
    const saved = (mySeat: number) => dayEvents(viewOf("night", { mySeat }), viewOf("morning", { mySeat, day: { morning: { saved: true } } }));
    same(saved(2).announces, saved(3).announces);
    same(saved(2).lines, saved(3).lines);
    same(saved(2).announces, [{ text: "누군가를 지켜냈어요", icon: "heal", at: 400, ms: 2400 }]);
  });
});

describe("policeResultOf — 경찰 조사 결과 판정 (A1, E6 #35, L8)", () => {
  const withMe = (v: RoomView, me: Partial<RoomView["me"]>): RoomView => ({ ...v, me: { ...v.me, ...me } });
  const police = (phase: PhaseId, records: NonNullable<RoomView["me"]["records"]>, day: Partial<DayView> = {}, mySeat = 1): RoomView =>
    withMe(viewOf(phase, { mySeat, day }), { role: "police", records });

  it("밤 → 아침에 me.records 끝에 그 밤 일차의 줄이 새로 생기면 { seat, isMafia }", () => {
    const prev = police("night", []);
    expect(policeResultOf(prev, police("morning", [{ n: 1, target: 2, isMafia: false }]))).toEqual({ seat: 2, isMafia: false });
    expect(policeResultOf(prev, police("morning", [{ n: 1, target: 4, isMafia: true }]))).toEqual({ seat: 4, isMafia: true });
  });

  it("2라운드 밤: 앞선 밤 기록이 있어도 이번 밤 일차의 새 줄만 센다", () => {
    const old = { n: 1, target: 3, isMafia: false };
    const prev = police("night", [old], { n: 2 });
    expect(policeResultOf(prev, police("morning", [old, { n: 2, target: 0, isMafia: true }], { n: 2 }))).toEqual({ seat: 0, isMafia: true });
    expect(policeResultOf(prev, police("morning", [old], { n: 2 }))).toBeNull();
  });

  it("경찰이 그 밤에 안 골랐으면(줄이 안 늘었으면) null", () => {
    expect(policeResultOf(police("night", []), police("morning", []))).toBeNull();
  });

  it("경찰이 아닌 view(시민·마피아 일지 줄 모양 포함)는 null", () => {
    const citizenPrev = withMe(viewOf("night"), { role: "citizen" });
    const citizenCur = withMe(viewOf("morning"), { role: "citizen" });
    expect(policeResultOf(citizenPrev, citizenCur)).toBeNull();
    const mafiaCur = withMe(viewOf("morning"), { role: "mafia", records: [{ n: 1, target: 2, died: true }] });
    expect(policeResultOf(withMe(viewOf("night"), { role: "mafia", records: [] }), mafiaCur)).toBeNull();
  });

  it("첫 스냅샷(prev 없음)·밤이 아닌 prev·아침이 아닌 cur 는 null", () => {
    const cur = police("morning", [{ n: 1, target: 2, isMafia: false }]);
    expect(policeResultOf(null, cur)).toBeNull();
    expect(policeResultOf(police("lobby", []), cur)).toBeNull();
    expect(policeResultOf(police("night", []), police("dayAnnounce", [{ n: 1, target: 2, isMafia: false }]))).toBeNull();
  });
});

describe("dayEvents — 경찰 화면 순서 (UI-SPEC 245·266행, E6 #35)", () => {
  const police = (phase: PhaseId, records: NonNullable<RoomView["me"]["records"]>, players?: PublicPlayer[], day: Partial<DayView> = {}): RoomView => {
    const v = viewOf(phase, { mySeat: 1, day, ...(players ? { players } : {}) });
    return { ...v, me: { ...v.me, role: "police", records } };
  };

  it("경찰 화면: 알림 2.6초 2.2초, 채팅 hot 줄도 2.6초, 2.4초에 로컬 카드 { 대상 닉네임, '마피아 아님' }", () => {
    const events = dayEvents(police("night", []), police("morning", [{ n: 1, target: 2, isMafia: false }], undefined, { morning: {} }));
    same(events.announces, [{ text: "아무 일도 없었습니다", at: 2600, ms: 2200 }]);
    same(events.lines, [{ kind: "hot", text: "아무 일도 없었습니다", at: 2600 }]);
    same(events.localCards, [{ at: 2400, seat: 2, title: "도윤", text: "마피아 아님" }]);
    same([ANNOUNCE_POLICE_AT, ANNOUNCE_POLICE_MS, POLICE_CARD_AT], [2600, 2200, 2400]);
  });

  it("대상이 마피아면 본문 '마피아', 피해자 문장도 2.6초", () => {
    const events = dayEvents(police("night", []), police("morning", [{ n: 1, target: 4, isMafia: true }], undefined, { morning: { eliminated: 3 } }));
    same(events.announces, [{ text: "지호 님이 탈락했어요", icon: "target", at: 2600, ms: 2200 }]);
    same(events.localCards, [{ at: 2400, seat: 4, title: "하윤", text: "마피아" }]);
  });

  it("경찰이 그 밤에 고르지 않았으면 0.4초 보통 순서이고 카드가 없다", () => {
    const events = dayEvents(police("night", []), police("morning", [], undefined, { morning: {} }));
    same(events.announces, [{ text: "아무 일도 없었습니다", at: 400, ms: 2400 }]);
    expect(events.localCards ?? []).toEqual([]);
  });

  it("경찰이 그 밤에 암살당했다면 조사 결과가 사라진 뒤 본인 결과를 받는다", () => {
    const alive = NAMES.map((n, seat) => pl(seat, n));
    const dead = NAMES.map((n, seat) => pl(seat, n, seat !== 1));
    const events = dayEvents(police("night", [], alive), police("morning", [{ n: 1, target: 2, isMafia: false }], dead, { morning: { eliminated: 1 } }));
    same(events.announces, [{ text: "암살당했습니다", icon: "ghost", at: 2600, ms: 2000 }]);
    same(events.localCards, [{ at: 2400, seat: 2, title: "도윤", text: "마피아 아님" }]);
  });

  it("시민 화면에는 로컬 카드가 없고 결과 문구가 어디에도 없다 (L8, T-09-40)", () => {
    const events = dayEvents(viewOf("night", { mySeat: 3 }), viewOf("morning", { mySeat: 3, day: { morning: {} } }));
    expect(events.localCards ?? []).toEqual([]);
    expect(text(events).includes("마피아")).toBe(false);
  });

  it("재접속 첫 스냅샷·reset 은 카드가 없다", () => {
    const cur = police("morning", [{ n: 1, target: 2, isMafia: false }], undefined, { morning: {} });
    expect(dayEvents(null, cur).localCards ?? []).toEqual([]);
    expect(dayEvents(police("night", []), cur, { reset: true }).localCards ?? []).toEqual([]);
  });
});

// ---- 09.1.1-14: 결선(runoff) 채팅 줄·알림·헤더 (UI-SPEC D, Copywriting Contract) ----
const runoffOf = (step: 0 | 1 | 2, opts: ViewOpts & { tally?: [number, number]; cand?: [number, number] } = {}): RoomView =>
  viewOf("runoff", { ...opts, day: { runoff: { cand: opts.cand ?? [2, 3], step, ...(opts.tally !== undefined ? { tally: opts.tally } : {}) }, ...opts.day } });

describe("dayEvents — 결선 (09.1.1-14)", () => {
  it("지목 → 결선: system 줄 '결선 시작', 알림 없음", () => {
    const events = dayEvents(nominationOf([[0, 2], [1, 3], [2, 3], [3, 2]]), runoffOf(0));
    same(events.lines, [{ kind: "system", text: "결선 시작" }]);
    same(events.announces, []);
  });

  it("결선 → 유언 단계: 결선 득표 줄도 없다(22-11 D-23 — 변론 줄 삭제)", () => {
    const toDefense = (candidate: number) => viewOf("defense", { day: { candidate } });
    same(dayEvents(runoffOf(2, { tally: [3, 1] }), toDefense(2)).lines, []);
    same(dayEvents(runoffOf(1), toDefense(3)).lines, []);
  });

  it("결선 → 밤(또 동점, U-5): '처형 없음' 줄과 알림 하나만", () => {
    const events = dayEvents(runoffOf(2, { tally: [2, 2] }), viewOf("night", { day: { noExecution: { reason: "tie" } } }));
    same(events.lines, [{ kind: "system", text: "처형 없음" }]);
    same(events.announces, [{ text: "처형 없음", at: 0, ms: 1400 }]);
  });

  it("지목 → 밤은 여전히 같다", () => {
    const events = dayEvents(nominationOf([[0, 1], [1, 0]]), viewOf("night", { day: { noExecution: { reason: "tie" } } }));
    same(events.lines, [{ kind: "system", text: "처형 없음" }]);
  });

  it("결선 줄에 역할 단어가 없다", () => {
    for (const [a, b] of [[nominationOf([]), runoffOf(0)], [runoffOf(2, { tally: [3, 1] }), defenseView()]] as [RoomView, RoomView][]) {
      const out = text(dayEvents(a, b));
      for (const word of ROLE_WORDS) expect(out.includes(word)).toBe(false);
    }
  });
});

describe("headerFor — 결선 (UI-SPEC D-2)", () => {
  it("제목 '결선'. 후보 아닌 산 사람은 투표 중에만 '둘 중 한 명을 눌러요', 앞머리·결과는 제목만", () => {
    same(headerFor(runoffOf(1)), { title: "결선", hint: "둘 중 한 명을 눌러요" });
    same(headerFor(runoffOf(0)), { title: "결선" });
    same(headerFor(runoffOf(2, { tally: [1, 1] })), { title: "결선" });
  });
  it("후보 본인은 '결과를 기다려요'", () => {
    same(headerFor(runoffOf(1, { mySeat: 2 })), { title: "결선", hint: "결과를 기다려요" });
    same(headerFor(runoffOf(1, { mySeat: 3 })), { title: "결선", hint: "결과를 기다려요" });
  });
  it("유령은 기존 '모두의 직업이 보여요'", () => {
    const players = NAMES.map((name, seat) => pl(seat, name, seat !== 0));
    same(headerFor(runoffOf(1, { players })), { title: "결선", hint: "모두의 직업이 보여요" });
  });
});

// ---- 09.1.1-15: 마지막 3인(showdown) 제목·안내·채팅 줄 (UI-SPEC E-1·E-2·E-3) ----
const showdownOf = (showdown: ShowdownView, opts: ViewOpts = {}): RoomView =>
  viewOf("showdown", { ...opts, players: opts.players ?? NAMES.map((name, seat) => pl(seat, name, seat < 3)), day: { showdown, ...opts.day } });

describe("headerFor — 마지막 3인 (UI-SPEC E-1·E-2·E-3)", () => {
  it("제목 '마지막 셋'. 모이는 중·남의 한마디 차례·공개는 제목만", () => {
    same(headerFor(showdownOf({ order: [0, 1, 2], i: -1 })), { title: "마지막 셋" });
    same(headerFor(showdownOf({ order: [0, 1, 2], i: 1, endsAt: 9000 })), { title: "마지막 셋" });
    same(headerFor(showdownOf({ order: [0, 1, 2], i: 4, points: [] })), { title: "마지막 셋" });
  });
  it("내 한마디 차례에는 '한마디를 골라요'(확정 뒤에는 제목만)", () => {
    same(headerFor(showdownOf({ order: [0, 1, 2], i: 0, endsAt: 9000 })), { title: "마지막 셋", hint: "한마디를 골라요" });
    same(headerFor(showdownOf({ order: [0, 1, 2], i: 0, endsAt: 9000, doneAt: 5000, word: "안녕" })), { title: "마지막 셋" });
  });
  it("동시 지목에서 산 세 사람은 '의심되는 사람을 눌러요'", () => {
    same(headerFor(showdownOf({ order: [0, 1, 2], i: 3, endsAt: 9000, voted: [] })), { title: "마지막 셋", hint: "의심되는 사람을 눌러요" });
  });
  it("유령은 기존 '모두의 직업이 보여요'", () => {
    same(headerFor(showdownOf({ order: [0, 1, 2], i: 3, endsAt: 9000, voted: [] }, { mySeat: 3 })), { title: "마지막 셋", hint: "모두의 직업이 보여요" });
  });
});

describe("dayEvents — 마지막 3인 진입 (09.1.1-15)", () => {
  it("낮 시작 → showdown: system 줄 '마지막 셋', 알림 없음", () => {
    const events = dayEvents(viewOf("dayAnnounce"), showdownOf({ order: [0, 1, 2], i: -1 }));
    same(events.lines, [{ kind: "system", text: "마지막 셋" }]);
    same(events.announces, []);
  });

  it("마지막 3인 1-1-1 → 밤(09.1.1-16, U-5): '처형 없음' 줄과 알림 1.4초 하나만", () => {
    const events = dayEvents(showdownOf({ order: [0, 1, 2], i: 4, points: [{ seat: 0, target: 1 }, { seat: 1, target: 2 }, { seat: 2, target: 0 }] }), viewOf("night", { day: { noExecution: { reason: "tie" } } }));
    same(events.lines, [{ kind: "system", text: "처형 없음" }]);
    same(events.announces, [{ text: "처형 없음", at: 0, ms: 1400 }]);
  });

  it("마지막 3인 → 밤인데 처형 없음 이유가 없으면(다른 경로, U-5) 알림이 없다", () => {
    const events = dayEvents(showdownOf({ order: [0, 1, 2], i: 4, points: [] }), viewOf("night"));
    same(events.announces, []);
  });
});

describe("지목 화면 (산 다섯 명)", () => {
  it("제목은 '지목', 안내 줄·시작 줄은 없다", () => {
    same(headerFor(nominationOf([])), { title: "지목" });
    const events = dayEvents(viewOf("discussion"), nominationOf([]));
    same(events.lines, []);
  });

  it("유령은 같은 제목에 기존 유령 안내", () => {
    const players = NAMES.map((name, seat) => pl(seat, name, seat !== 0));
    same(headerFor(nominationOf([], { players })), { title: "지목", hint: "모두의 직업이 보여요" });
  });

  it("집계: 선두·과반·majority (산 5명 → 과반 3)", () => {
    const two = pointsTally(nominationOf([[1, 2], [3, 2], [4, 0]]));
    expect(two.leader).toBe(2);
    expect(two.majority).toBe(3);
    expect("sure" in two).toBe(false); // 과반 도장(sure)은 22-13 에서 지웠다
  });

  it("집계: 동점이면 leader 없음", () => {
    const tie = pointsTally(nominationOf([[1, 2], [3, 2], [4, 0], [2, 0]]));
    expect(tie.leader).toBeUndefined();
  });

  it("동점·0표로 밤에 들어오면 '처형 없음' 줄과 알림 1400ms", () => {
    const night = viewOf("night", { day: { noExecution: { reason: "tie" } } });
    const events = dayEvents(nominationOf([[1, 2], [3, 0]]), night);
    same(events.lines, [{ kind: "system", text: "처형 없음" }]);
    same(events.announces[0], { text: "처형 없음", at: 0, ms: 1400 });
    const zero = dayEvents(nominationOf([]), viewOf("night", { day: { noExecution: { reason: "noVotes" } } }));
    same(zero.announces[0], { text: "처형 없음", at: 0, ms: 1400 });
  });
});

describe("headerFor — 단계 제목 (22-04: 원인 흐름 제목을 지웠다, 22-07: 판 종류가 없다)", () => {
  it("morning 은 '결과 발표'를 표시한다", () => {
    same(headerFor(viewOf("morning")), { title: "결과 발표" });
  });

  it("토론과 비공개 행동은 단계 이름을 표시한다", () => {
    same(headerFor(viewOf("discussion")), { title: "토론", hint: "이야기하며 마피아를 찾아요" });
    same(headerFor(viewOf("night")).title, "비공개 행동");
  });
});

describe("처형 없이 밤이 될 때 (부결·동점·0표)", () => {
  const night = (reason: "rejected" | "tie" | "noVotes") => viewOf("night", { day: { noExecution: { reason } } });
  const ONE = [{ text: "처형 없음", at: 0, ms: 1400 }];

  it("생사 투표 → 밤(부결): 공개 화면이 이미 '살았다'를 보였으므로 '{이름} 님 생존' 줄만 남는다", () => {
    const events = dayEvents(verdictView(), night("rejected"));
    same(events.lines, [{ kind: "system", text: "지호 님 생존" }]);
    same([events.announces, events.fx], [[], []]);
  });

  it("지목 → 밤(동점·0표): 이유와 무관하게 같은 알림 한 가지", () => {
    for (const reason of ["tie", "noVotes"] as const) {
      const events = dayEvents(nominationOf([[0, 1], [1, 0]]), night(reason));
      same(events.announces, ONE);
      same(events.lines, [{ kind: "system", text: "처형 없음" }]);
    }
  });

  it("이유가 없는 밤(다른 경로)에는 알림이 없다", () => {
    same(dayEvents(verdictView(), viewOf("night")).announces, []);
  });
});

describe("정답 공개 알림 시간표 (23-07, D-22, P23-20)", () => {
  const reveal = (day: Partial<DayView> = {}) => viewOf("answerReveal", { day: { keyword: { genre: "영화", answer: "해리포터" }, ...day } });
  const exec = () => viewOf("execution", { day: { execution: { seat: 1, mafia: false } } });
  const ANSWER = { text: "해리포터", label: "제시어" };

  it("ANNOUNCE_NOEXEC_MS 는 서버 상수 NO_EXECUTION_MS 와 같은 값이다", () => {
    expect(ANNOUNCE_NOEXEC_MS).toBe(NO_EXECUTION_MS);
  });

  it("처형이 있었던 첫날: 처형 → 정답 공개는 정답 큰 글만 0초부터 12초, 처형 없음 줄·알림은 없다", () => {
    const events = dayEvents(exec(), reveal());
    same(events.announces, [{ ...ANSWER, at: 0, ms: ANSWER_REVEAL_MS }]);
    same(events.lines, []);
    same(events.fx, []);
  });

  it("처형 없는 첫날(부결·동점·0표): '처형 없음' 0~1.4초, 이어서 1.4초부터 정답 12초 — 두 큰 글이 겹치지 않는다", () => {
    for (const [prev, reason] of [
      [verdictView(), "rejected"],
      [nominationOf([[0, 1], [1, 0]]), "tie"],
      [nominationOf([]), "noVotes"],
    ] as const) {
      const events = dayEvents(prev, reveal({ noExecution: { reason } }));
      same(events.announces, [
        { text: "처형 없음", at: 0, ms: NO_EXECUTION_MS },
        { ...ANSWER, at: NO_EXECUTION_MS, ms: ANSWER_REVEAL_MS },
      ]);
      same(events.lines, [{ kind: "system", text: "처형 없음" }]);
      const [first, second] = events.announces;
      expect(first!.at + first!.ms).toBeLessThanOrEqual(second!.at);
    }
  });

  it("결선·마지막 3인 뒤 처형 없는 첫날도 같다", () => {
    for (const phase of ["runoff", "showdown"] as const) {
      const events = dayEvents(viewOf(phase), reveal({ noExecution: { reason: "tie" } }));
      expect(events.announces.map((a) => a.text)).toEqual(["처형 없음", "해리포터"]);
    }
  });

  it("정답 공개 → 밤: 첫날 밤 view 에 noExecution 이 남아 있어도 '처형 없음' 알림·줄이 다시 나오지 않는다(D-22)", () => {
    const night = viewOf("night", { day: { noExecution: { reason: "rejected" }, keyword: { genre: "영화", answer: "해리포터" } } });
    const events = dayEvents(reveal({ noExecution: { reason: "rejected" } }), night);
    same(events.announces, []);
    same(events.lines, []);
  });

  it("둘째 날 부결 → 밤도 '{이름} 님 생존' 줄뿐이다", () => {
    const night = viewOf("night", { day: { n: 2, noExecution: { reason: "rejected" } } });
    const events = dayEvents(verdictView(), night);
    same([events.lines, events.announces], [[{ kind: "system", text: "지호 님 생존" }], []]);
  });

  it("판을 떠난 사람은 정체 없이 떠났다는 줄 하나만 남는다 (결정 0130-10)", () => {
    const left = viewOf("discussion", { players: NAMES.map((name, seat) => (seat === 2 ? { ...pl(seat, name, false), gone: true as const } : pl(seat, name))) });
    same(dayEvents(viewOf("discussion"), left).lines, [{ kind: "system", text: "도윤 · 판을 떠났어요" }]);
    same(dayEvents(left, left).lines, []);
  });

  it("정답 큰 글의 글자는 view.day.keyword.answer 하나뿐이다 — 정답이 없으면 알림이 없다(T-23-25)", () => {
    const noAnswer = viewOf("answerReveal", { day: { keyword: { genre: "영화" } } });
    same(dayEvents(exec(), noAnswer).announces, []);
  });

  it("역할이 달라도 같은 알림이다(T-23-27)", () => {
    const base = dayEvents(exec(), reveal()).announces;
    for (const role of ["mafia", "citizen", "police", "doctor"] as const) {
      const v = { ...reveal(), me: { seat: 0, isHost: false, role } } as RoomView;
      same(dayEvents(exec(), v).announces, base);
    }
  });

  it("answerStillOf: 재접속 첫 화면은 서버 시계(phaseEndsAt - serverNow) 남은 시간만, 정답 길이 이내로 — 마감이 없거나 지났거나 정답 단계가 아니면 null", () => {
    const left = (ms: number | null) => ({ ...reveal(), serverNow: 5_000, phaseEndsAt: ms === null ? null : 5_000 + ms }) as RoomView;
    same(answerStillOf(left(1500)), { ...ANSWER, ms: 1500 });
    same(answerStillOf(left(13400)), { ...ANSWER, ms: ANSWER_REVEAL_MS });
    expect(answerStillOf(left(0))).toBeNull();
    expect(answerStillOf(left(null))).toBeNull();
    expect(answerStillOf(viewOf("night", { day: { keyword: { genre: "영화", answer: "해리포터" } } }))).toBeNull();
    expect(answerStillOf(viewOf("answerReveal", { day: { keyword: { genre: "영화" } } }))).toBeNull();
  });
});

describe("정답 공개 머리 제목 (23-07, P23-2)", () => {
  it("answerReveal 제목은 '제시어' 이고 안내 줄이 없다(띠가 빈 줄이라 큰 글이 말한다)", () => {
    same(headerFor(viewOf("answerReveal", { day: { keyword: { genre: "영화", answer: "해리포터" } } })), { title: "제시어" });
  });
});
