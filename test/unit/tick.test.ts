import { describe, expect, it } from "vitest";
import {
  ASSIGNING_MS,
  DAY_ANNOUNCE_MS,
  DEFENSE_MS,
  DISCUSSION_MS,
  EXECUTION_MS,
  MORNING_MS,
  NIGHT_MS,
  POINT_PICK_MS,
  POINT_REVEAL_MS,
  VERDICT_CAST_MS,
  VERDICT_REVEAL_MS,
  VERDICT_SPARED_MS,
  PHASE_DEFS,
  ROLE_REVEAL_MS,
} from "../../shared/game/phases";
import { ROOM_TTL_MS } from "../../shared/game/room";
import { RULES } from "../../shared/game/ruleset";
import type { Player, RoomState } from "../../shared/game/room";
import { enterDayAnnounce, nextWakeAt, tick } from "../../shared/game/tick";
import { seededRandInt } from "../helpers/seededRandom";
import { castPoints, everyoneAt, revealVerdict, stateWithVerdict, unanimous } from "../helpers/voteState";
import type { PhaseId } from "../../shared/protocol";

const GAME_RULES = RULES;

function player(i: number, connected: boolean): Player {
  return {
    id: `p${i}`,
    token: `token-p${i}-0123456789`,
    seat: i,
    nickname: `이름${i}`,
    nicknameKey: `이름${i}`,
    joinSeq: i,
    connected,
    connId: connected ? `c${i}` : null,
  };
}

/** 4명이 앉은 방. 기본은 전원 연결. */
function stateIn(
  phase: PhaseId,
  phaseEndsAt: number | null,
  opts: { connected?: boolean; expiresAt?: number } = {},
): RoomState {
  const connected = opts.connected ?? true;
  return {
    code: "000420",
    createdAt: 0,
    expiresAt: opts.expiresAt ?? ROOM_TTL_MS,
    phase,
    phaseEndsAt,
    hostId: "p0",
    nextJoinSeq: 4,
    players: [0, 1, 2, 3].map((i) => player(i, connected)),
  };
}

/** 지목 전체 길이(고르기 + 공개). 아무도 고르지 않아도 같다. */
const NOMINATION_SPAN = POINT_PICK_MS + POINT_REVEAL_MS;
/** 토론 마감(T) → 지목 진입 상태(day 1). */
const nominationFrom = (T: number): RoomState => tick({ ...stateIn("discussion", T), day: 1 }, T);
const rnd = (): ((n: number) => number) => seededRandInt(7);
/** 낮 시작 발표 마감부터 토론 마감까지의 앞부분: 낮 시작 발표뿐이다(22페이즈에서 심부름 단계가 없어졌다). */
const DAY_TO_TALK_MS = DAY_ANNOUNCE_MS;

describe("PHASE_DEFS (단계 표, D-01·D-02·D-19·D-20, NIGHT-05·NIGHT-06)", () => {
  it("단계는 열여섯 개다 — lobby·assigning·roleReveal·keyword(23-01, 첫날 키워드 카드), 낮 두 단계(낮 시작·토론, 순차 주장·공개 연출 단계 없음, D-07, CHAT-06), 지목·동점 결선·마지막 3인 결전·변론·찬반·처형(결정 0060·0066-4·0066-5, 옛 처형 여부 투표·후보 선택·공개 단계 없음), 첫날 정답 공개(23-05), 밤·아침, 판 종료", () => {
    const keys = Object.keys(PHASE_DEFS).sort();
    expect(`${keys.length}:${keys.join(",")}`).toBe(
      "16:answerReveal,assigning,dayAnnounce,defense,discussion,ended,execution,keyword,lobby,morning,night,nomination,roleReveal,runoff,showdown,verdict",
    );
  });

  it("길이·다음 단계·역할 노출 여부가 표대로다", () => {
    // 한 줄 문자열로 비교한다 — 보고서가 여러 줄 diff 없이 TAP 으로 읽힌다.
    // 형식: 길이/다음 단계/역할 노출 여부
    const row = (id: PhaseId) => {
      const d = PHASE_DEFS[id];
      return `${d?.durationMs}/${d?.next}/${d?.revealsOwnRole}`;
    };
    expect(row("lobby")).toBe("null/null/false");
    expect(row("showdown")).toBe("2000/night/true"); // 마지막 3인 결전 모이기 2초 → 기본 다음은 night(결정 0066-5, 2표 이상이면 훅이 execution 으로)
    expect(row("runoff")).toBe("1000/defense/true"); // 동점 결선 앞머리 1초 → 기본 다음은 최후 변론(결정 0066-4, 결선도 동점이면 훅이 night 로)
    expect(row("assigning")).toBe("3000/roleReveal/false");
    expect(row("roleReveal")).toBe("15000/keyword/true"); // 23-01: 역할 확인 다음은 첫날 키워드(D-01). 키워드가 없는 방은 마감 훅이 곧장 dayAnnounce 로 보낸다(D-29)
    expect(row("keyword")).toBe("35000/dayAnnounce/true");
    expect(row("dayAnnounce")).toBe("2000/discussion/true"); // 낮 시작 발표 다음이 곧바로 토론(22페이즈 D-04, 순차 주장 단계 없음 CHAT-06)
    expect(row("discussion")).toBe("90000/nomination/true"); // 토론 다음은 동시 지목(결정 0130-1)
    expect(row("nomination")).toBe("7300/defense/true"); // 진입 길이 = 고르기. 동률·0표면 마감 훅이 night 로 보낸다
    expect(row("defense")).toBe("15000/verdict/true"); // 최후 변론 다음은 생사 투표
    expect(row("verdict")).toBe("6300/execution/true"); // 진입 길이 = 던지기. 부결이면 마감 훅이 night 로 보낸다
    expect(row("execution")).toBe("11500/night/true"); // 표는 night 그대로 — 첫날 키워드 판은 마감 훅이 answerReveal 로 보낸다(23-05)
    expect(row("answerReveal")).toBe("12000/night/true"); // 23-05: 첫날 정답 공개 12초
    expect(row("night")).toBe("30000/morning/true");
    expect(row("morning")).toBe("5000/dayAnnounce/true");
    expect(row("ended")).toBe("null/null/true");
    expect(ASSIGNING_MS).toBe(3000);
    expect(ROLE_REVEAL_MS).toBe(15000);
    expect(DAY_ANNOUNCE_MS).toBe(2000);
    expect(DISCUSSION_MS).toBe(90000);
    expect(NIGHT_MS).toBe(30000);
    expect(MORNING_MS).toBe(5000);
  });
});

describe("tick (순수 단계 진행)", () => {
  it("마감 전에는 같은 객체를 돌려준다", () => {
    const s = stateIn("assigning", 4000);
    expect(tick(s, 3999)).toBe(s);
  });

  it("마감과 정확히 같은 순간에 다음 단계로 넘어가고 새 마감은 이전 마감 + 다음 단계 길이다", () => {
    const s = stateIn("assigning", 4000);
    const next = tick(s, 4000);
    expect(next.phase).toBe("roleReveal");
    expect(next.phaseEndsAt).toBe(19000);
  });

  it("알람이 늦게 와도 마감은 now 가 아니라 이전 마감 기준이다", () => {
    const s = stateIn("assigning", 4000);
    const next = tick(s, 4500);
    expect(next.phase).toBe("roleReveal");
    expect(next.phaseEndsAt).toBe(19000);
  });

  it("역할 확인 마감에 낮 시작 발표로 넘어가고 일차 1 이 된다 — 진입 훅은 day 말고 새 키를 더하지 않는다(결과 키 목록에 messages·extendUsed 가 없다) (결정 0017-5·0017-7)", () => {
    const s = stateIn("roleReveal", 19000);
    const next = tick(s, 19000);
    expect(next.phase).toBe("dayAnnounce");
    expect(next.phaseEndsAt).toBe(21000);
    expect(next.day).toBe(1);
    expect(Object.keys(next).includes("messages")).toBe(false);
    expect(Object.keys(next).includes("extendUsed")).toBe(false);
  });

  it("토론 마감(T)에 동시 지목으로 넘어가 고르기 마감 T+7300, 일차는 그대로다 (결정 0130-1·2)", () => {
    const T = 100_000;
    const next = nominationFrom(T);
    expect(`${next.phase}/${next.day}/${next.phaseEndsAt}/${JSON.stringify(next.pointing)}`).toBe(`nomination/1/${T + POINT_PICK_MS}/{"step":"pick"}`);
    expect(Object.keys(next).includes("messages") || Object.keys(next).includes("extendUsed")).toBe(false);
  });

  it("고르기 마감에 지목에 머문 채 공개 구간(마감 +6500)이 열린다", () => {
    const T = 100_000;
    const shown = tick(nominationFrom(T), T + POINT_PICK_MS);
    expect(`${shown.phase}/${shown.pointing?.step}/${shown.phaseEndsAt}`).toBe(`nomination/reveal/${T + NOMINATION_SPAN}`);
  });

  it("아무도 고르지 않은 지목을 한 번에 따라잡으면 표의 기본 다음 단계(변론)가 아니라 밤으로 간다 — 훅의 next 가 표보다 앞선다", () => {
    const T = 100_000;
    const nomination = nominationFrom(T);
    const end = T + NOMINATION_SPAN;
    expect(tick(nomination, end - 1).phase).toBe("nomination");
    const night = tick(nomination, end);
    expect(`${night.phase}/${night.day}/${night.phaseEndsAt}`).toBe(`night/1/${end + NIGHT_MS}`);
    expect(night.pointing).toBeUndefined();
    expect(night.voteLog).toEqual([{ n: 1, exec: { yes: 0, no: 0, passed: false }, cand: {}, points: [], reason: "noVotes" }]);
  });

  it("지목 공개 마감에 단독 최다면 최후 변론(마감 +15000)으로, 동률이면 밤으로 간다", () => {
    const T = 100_000;
    const nomination = nominationFrom(T);
    const oneEnd = castPoints(nomination, { 0: 2, 1: 2, 2: 3 });
    const one = tick(oneEnd, oneEnd.phaseEndsAt!);
    expect(`${one.phase}/${one.phaseEndsAt}/${JSON.stringify(one.verdict)}`).toBe(
      `defense/${oneEnd.phaseEndsAt! + DEFENSE_MS}/${JSON.stringify({ passed: false, candidate: 2 })}`,
    );
    const tieEnd = castPoints(nomination, { 0: 1, 1: 2, 2: 0 });
    const tie = tick(tieEnd, tieEnd.phaseEndsAt!);
    expect(`${tie.phase}/${tie.phaseEndsAt}`).toBe(`night/${tieEnd.phaseEndsAt! + NIGHT_MS}`);
    expect(tie.voteLog?.[0]?.cand).toEqual({});
    expect(tie.voteLog?.[0]?.reason).toBe("tie");
    expect(Object.hasOwn(tie, "verdict")).toBe(false);
  });

  // 기본판(결정 0072)에서 꺼짐 — 판 규칙의 runoff 를 켜면 다시 돈다
  it.skipIf(!GAME_RULES.runoff)("지목 마감에 최다가 정확히 둘 동점이면 결선(마감 +1000)으로, 아무도 안 던지고 결선을 지나면 밤(마감 사슬 1000+5000+1500)으로 간다 (결정 0066-4)", () => {
    const T = 100_000;
    const nomination = nominationFrom(T);
    const tieEnd = castPoints(nomination, { 0: 2, 1: 2, 2: 0, 3: 0 });
    const lead = tick(tieEnd, tieEnd.phaseEndsAt!);
    expect(`${lead.phase}/${lead.phaseEndsAt}/${JSON.stringify(lead.runoff)}`).toBe(`runoff/${tieEnd.phaseEndsAt! + 1000}/{"cand":[0,2],"step":0}`);
    const open = tick(lead, lead.phaseEndsAt!);
    expect(`${open.phase}/${open.phaseEndsAt! - lead.phaseEndsAt!}/${open.runoff?.step}`).toBe("runoff/5000/1");
    const shown = tick(open, open.phaseEndsAt!);
    expect(`${shown.phase}/${shown.phaseEndsAt! - open.phaseEndsAt!}/${shown.runoff?.step}`).toBe("runoff/1500/2");
    const night = tick(shown, shown.phaseEndsAt!);
    expect(`${night.phase}/${night.phaseEndsAt}`).toBe(`night/${shown.phaseEndsAt! + NIGHT_MS}`);
    expect(night.runoff).toBeUndefined();
    expect(night.voteLog?.[0]?.cand?.candidate).toBeUndefined();
  });

  it("변론 마감에 생사 투표(던지기 +6300)로, 던지기 마감에 공개 구간으로 이어진다 — 통과면 +7500 뒤 처형, 부결이면 +12200 뒤 밤", () => {
    const defense = stateWithVerdict(6, 1, "defense");
    const verdict = tick(defense, defense.phaseEndsAt!);
    expect(`${verdict.phase}/${verdict.phaseEndsAt}`).toBe(`verdict/${defense.phaseEndsAt! + VERDICT_CAST_MS}`);
    const castEnd = verdict.phaseEndsAt!;
    const passed = revealVerdict(verdict, unanimous(verdict, true));
    expect(passed.phaseEndsAt).toBe(castEnd + VERDICT_REVEAL_MS);
    const execution = tick(passed, passed.phaseEndsAt!);
    expect(`${execution.phase}/${execution.phaseEndsAt}`).toBe(`execution/${passed.phaseEndsAt! + EXECUTION_MS}`);
    const spared = revealVerdict(verdict, unanimous(verdict, false));
    expect(spared.phaseEndsAt).toBe(castEnd + VERDICT_SPARED_MS);
    const night = tick(spared, spared.phaseEndsAt!);
    expect(`${night.phase}/${night.phaseEndsAt}/${night.voteLog?.[0]?.reason}`).toBe(`night/${spared.phaseEndsAt! + NIGHT_MS}/rejected`);
    expect(night.players.every((p) => p.alive !== false)).toBe(true);
    expect(night.execution).toBeUndefined();
  });

  it("처형 진입에서 변론자만 탈락한다", () => {
    const execution = stateWithVerdict(6, 1, "execution");
    const defender = execution.verdict!.candidate!;
    expect(execution.players.filter((p) => p.alive === false).map((p) => p.seat).join(",")).toBe(String(defender));
    expect(execution.execution?.seat).toBe(defender);
  });

  it("늦은 알람이 지목 고르기에서 밤까지 한 번에 따라잡아도 마감이 이어지고 기록은 한 줄이다 (안 던진 표는 살린다)", () => {
    const T = 100_000;
    const nomination = nominationFrom(T);
    const picks = everyoneAt(nomination, 2);
    const pointed: RoomState = { ...nomination, players: nomination.players.map((p) => ({ ...p, nominate: picks[p.seat]! })) };
    const end = T + NOMINATION_SPAN + DEFENSE_MS + VERDICT_CAST_MS + VERDICT_SPARED_MS;
    const out = tick(pointed, end + 1, seededRandInt(4));
    expect(`${out.phase}/${out.phaseEndsAt}`).toBe(`night/${end + NIGHT_MS}`);
    expect(out.voteLog).toEqual([
      {
        n: 1,
        exec: { yes: 0, no: 3, passed: false },
        cand: { candidate: 2 },
        points: [0, 1, 2, 3].map((seat) => ({ seat, target: picks[seat]! })),
        votes: [],
        reason: "rejected",
      },
    ]);
  });

  it("판 종료(ended)는 마감이 없어 아무리 늦게 불러도 입력 그대로다", () => {
    const s = stateIn("ended", null);
    for (const now of [0, 1_000_000, Number.MAX_SAFE_INTEGER]) expect(tick(s, now)).toBe(s);
  });

  it("밤 마감 T+30000 에 아침(마감 T+35000), 아침 마감 T+35000 에 dayAnnounce(마감 T+37000)이고 일차가 1 오른다 (NIGHT-05, NIGHT-06)", () => {
    const T = 100_000;
    const night: RoomState = { ...stateIn("night", T + NIGHT_MS), day: 1 };
    const morning = tick(night, T + NIGHT_MS);
    expect(`${morning.phase}/${morning.day}/${morning.phaseEndsAt}`).toBe(`morning/1/${T + NIGHT_MS + MORNING_MS}`);
    const dayAnnounce = tick(morning, T + NIGHT_MS + MORNING_MS);
    expect(`${dayAnnounce.phase}/${dayAnnounce.day}/${dayAnnounce.phaseEndsAt}`).toBe(
      `dayAnnounce/2/${T + NIGHT_MS + MORNING_MS + DAY_ANNOUNCE_MS}`,
    );
  });

  it("늦은 알람: 토론 마감 뒤 한참 지나 불려도 밤·아침·다음 낮 마감이 이전 마감 연쇄로 계산된다", () => {
    const T = 100_000;
    const s: RoomState = { ...stateIn("discussion", T), day: 1 };
    // 마감: nomination(0표) → night +NIGHT_MS → morning +MORNING_MS → dayAnnounce +DAY_ANNOUNCE_MS → discussion +DISCUSSION_MS.
    const toDiscussion = NOMINATION_SPAN + NIGHT_MS + MORNING_MS + DAY_TO_TALK_MS;
    const out = tick(s, T + toDiscussion + 3_000, rnd());
    expect(`${out.phase}/${out.day}/${out.phaseEndsAt}`).toBe(`discussion/2/${T + toDiscussion + DISCUSSION_MS}`);
  });

  it("늦은 알람이 여러 낮 단계를 따라잡아도 중간 단계의 진입 훅이 루프 안에서 돈다 (RESEARCH Pattern 1)", () => {
    const s = stateIn("roleReveal", 19000);
    // 마감: dayAnnounce 21000 → discussion 111000. 37000 이면 토론이 한창이다.
    const next = tick(s, 21000 + 16000, rnd());
    expect(next.phase).toBe("discussion");
    expect(next.day).toBe(1); // dayAnnounce 훅이 한 번 돌았다
    expect(next.phaseEndsAt).toBe(21000 + DISCUSSION_MS);
  });

  it("한 바퀴를 한 번에 따라잡아도 일차가 정확히 한 번만 늘어난다 (밤·아침은 일차를 올리지 않는다)", () => {
    const T = 100_000;
    const s: RoomState = { ...stateIn("discussion", T), day: 1 };
    // 마감: nomination → (0표) night → morning → dayAnnounce → discussion (각 단계 길이를 이어 붙인다).
    const round = NOMINATION_SPAN + NIGHT_MS + MORNING_MS + DAY_TO_TALK_MS + DISCUSSION_MS;
    const next = tick(s, T + round - 5_000, rnd());
    expect(next.phase).toBe("discussion");
    expect(next.day).toBe(2);
    expect(next.phaseEndsAt).toBe(T + round);
    // 한 바퀴가 정확히 끝나는 순간에는 지목이 시작되고 일차는 그대로다.
    const vote = tick(s, T + round, rnd());
    expect(vote.phase).toBe("nomination");
    expect(vote.day).toBe(2);
    expect(vote.phaseEndsAt).toBe(T + round + POINT_PICK_MS);
    // 표가 없으면 그 마감에 밤이 시작되고 일차는 그대로다.
    const night = tick(s, T + round + NOMINATION_SPAN, rnd());
    expect(night.phase).toBe("night");
    expect(night.day).toBe(2);
    expect(night.phaseEndsAt).toBe(T + round + NOMINATION_SPAN + NIGHT_MS);
  });

  it("아주 늦게 불리면 여러 단계를 한 번에 따라잡는다", () => {
    const s = stateIn("assigning", 4000);
    const next = tick(s, 21000 + 30000, rnd());
    expect(next.phase).toBe("discussion"); // roleReveal 19000 → dayAnnounce 21000 → discussion 111000
    expect(next.phaseEndsAt).toBe(21000 + DISCUSSION_MS);
    expect(next.day).toBe(1);
  });

  it("lobby 는 어떤 now 에도 같은 객체다", () => {
    const lobby = stateIn("lobby", null);
    for (const now of [0, 1, 1_000_000, Number.MAX_SAFE_INTEGER]) {
      expect(tick(lobby, now)).toBe(lobby);
    }
  });

  it("같은 now 로 두 번 불러도 결과가 같다 (알람 at-least-once)", () => {
    const s = stateIn("assigning", 4000);
    for (const now of [4000, 4500, 19000, 30000, 50000, 200000]) {
      const once = tick(s, now, rnd());
      expect(JSON.stringify(tick(once, now, rnd()))).toBe(JSON.stringify(once));
    }
    const T = 100_000;
    const discussion: RoomState = { ...stateIn("discussion", T), day: 1 };
    const nightStart = T + NOMINATION_SPAN;
    for (const now of [
      T,
      nightStart,
      nightStart + NIGHT_MS,
      nightStart + NIGHT_MS + MORNING_MS,
      nightStart + NIGHT_MS + MORNING_MS + DAY_ANNOUNCE_MS,
      nightStart + NIGHT_MS + MORNING_MS + DAY_TO_TALK_MS,
    ]) {
      const once = tick(discussion, now, rnd());
      expect(JSON.stringify(tick(once, now, rnd()))).toBe(JSON.stringify(once));
    }
  });

  it("tick 은 난수 함수를 부르지 않는다 — 낮·밤 어느 구간을 지나도 호출이 없다(22페이즈에서 심부름 진입의 난수가 없어졌다)", () => {
    const T = 100_000;
    const calls: number[] = [];
    const randInt = (n: number): number => {
      calls.push(n);
      return n - 1;
    };
    tick({ ...stateIn("discussion", T), day: 1 }, T + 200_000, randInt);
    tick(stateIn("assigning", 4000), 30_000, randInt);
    tick({ ...stateIn("night", T), day: 1 }, T, randInt);
    expect(calls).toEqual([]);
  });

  it("연결 여부를 보지 않는다 — 전원 끊겨도 같은 결과다 (D-05, D-18)", () => {
    const online = tick(stateIn("assigning", 4000), 30000, rnd());
    const offline = tick(stateIn("assigning", 4000, { connected: false }), 30000, rnd());
    expect(offline.phase).toBe("discussion");
    expect(offline.phase).toBe(online.phase);
    expect(offline.phaseEndsAt).toBe(online.phaseEndsAt);
    expect(offline.day).toBe(online.day);
  });

  it("입력 상태를 바꾸지 않는다", () => {
    const s = stateIn("assigning", 4000);
    const before = JSON.stringify(s);
    tick(s, 30000, rnd());
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe("enterDayAnnounce (낮 진입 훅)", () => {
  it("enterDayAnnounce: 일차가 없으면 1, 있으면 +1, 다른 필드는 같은 참조, 결과에 messages·extendUsed 키가 없다", () => {
    const base = stateIn("dayAnnounce", 21000);
    const first = enterDayAnnounce(base);
    expect(first.day).toBe(1);
    expect(Object.keys(first).includes("messages") || Object.keys(first).includes("extendUsed")).toBe(false);
    const fourth = enterDayAnnounce({ ...base, day: 4 });
    expect(fourth.day).toBe(5);
    expect(fourth.players).toBe(base.players);
    expect(fourth.phase).toBe("dayAnnounce");
    expect(fourth.phaseEndsAt).toBe(21000);
  });
});

describe("tick - 늦은 알람의 따라잡기 훅 순서 (밤·아침을 건너 dayAnnounce → discussion)", () => {
  it("discussion 에서 한 번에 다음 낮 discussion 까지 따라잡아도 낮 시작 훅이 한 번 돌고 claim 계열 키가 생기지 않는다", () => {
    const T = 100_000;
    const s: RoomState = { ...stateIn("discussion", T), day: 1 };
    const dayAnnounceEnd = T + NOMINATION_SPAN + NIGHT_MS + MORNING_MS + DAY_TO_TALK_MS;
    const out = tick(s, dayAnnounceEnd, rnd());
    expect(`${out.phase}/${out.day}/${out.phaseEndsAt}`).toBe(`discussion/2/${dayAnnounceEnd + DISCUSSION_MS}`);
    for (const key of ["claimOrder", "claimIdx", "claimStart", "claimPick", "claimLog"]) expect(Object.hasOwn(out, key)).toBe(false);
  });
});

describe("nextWakeAt (알람 하나로 단계 마감과 방 만료)", () => {
  it("lobby 는 방 만료 시각이다", () => {
    expect(nextWakeAt(stateIn("lobby", null))).toBe(ROOM_TTL_MS);
  });

  it("단계 마감이 만료보다 이르면 단계 마감이다", () => {
    expect(nextWakeAt(stateIn("assigning", 4000))).toBe(4000);
  });

  it("방 만료가 더 이르면 방 만료다", () => {
    expect(nextWakeAt(stateIn("roleReveal", 19000, { expiresAt: 10000 }))).toBe(10000);
  });

  it("discussion 은 단계 마감이 만료보다 이르면 단계 마감이다", () => {
    expect(nextWakeAt(stateIn("discussion", 100_000))).toBe(100_000);
  });

  it("방장 이양 시각은 일반방과 테스트방 모두 disconnectedAt + 45초다 (D-17)", () => {
    const base = stateIn("lobby", null);
    const down = (s: RoomState): RoomState => ({
      ...s,
      players: s.players.map((p) => (p.id === "p0" ? { ...p, connected: false, connId: null, disconnectedAt: 1000 } : p)),
    });
    expect(nextWakeAt(down(base))).toBe(46_000);
    expect(nextWakeAt(down({ ...base, testMode: true }))).toBe(46_000);
    // 방 만료가 더 이르면 만료다.
    expect(nextWakeAt(down({ ...base, expiresAt: 500 }))).toBe(500);
  });
});

describe("낮 심판 구간 길이 (결정 0130)", () => {
  it("지목부터 처형까지는 인원과 무관하게 고정 54.1초이고, 살아난 날은 47.3초 뒤 밤이다 (앞머리 제외)", () => {
    const toVerdict = NOMINATION_SPAN + DEFENSE_MS + VERDICT_CAST_MS;
    expect(toVerdict + VERDICT_REVEAL_MS + EXECUTION_MS).toBe(54_100);
    expect(toVerdict + VERDICT_SPARED_MS).toBe(47_300);
  });
});

// 07-08: 순차 주장 단계 제거 — 낮 시작 발표 다음이 바로 토론이다(CHAT-06).
describe("tick - 낮 흐름에 순차 주장 단계가 없다 (07-08, CHAT-06)", () => {
  it("07-08 dayAnnounce 마감 다음이 곧바로 discussion 이며 마감은 이전 마감 + DISCUSSION_MS 다(22페이즈에서 심부름 단계가 없어졌다)", () => {
    const T = 50_000;
    const out = tick({ ...stateIn("dayAnnounce", T), day: 1 }, T, rnd());
    expect(`${out.phase}/${out.phaseEndsAt}`).toBe(`discussion/${T + DISCUSSION_MS}`);
  });

  it("07-08 늦은 알람으로 roleReveal 에서 한 번에 따라잡아도 roleReveal → dayAnnounce → discussion 순서이고 일차는 1이다", () => {
    const out = tick(stateIn("roleReveal", 19_000), 19_000 + DAY_TO_TALK_MS + 500, rnd());
    expect(`${out.phase}/${out.day}/${out.phaseEndsAt}`).toBe(`discussion/1/${19_000 + DAY_TO_TALK_MS + DISCUSSION_MS}`);
  });
});

// ---- 09-07 Task 2: 아침 마감은 진입 훅 뒤 상태의 길이로 정해진다 (MORN-04, L6) ----
describe("tick: 아침 마감 = 진입 + morningMsOf (MORN-04, 결정 0061-13)", () => {
  const T = 100_000;
  /** 5명, p0 마피아·p1~p4 시민. 마피아가 p1 을 고른 밤이고 p1 은 유언을 남겼다. */
  function nightWith(extra: Partial<RoomState> = {}, doctorSaves = false): RoomState {
    const base = stateIn("night", T + NIGHT_MS);
    const players = [0, 1, 2, 3].map((i): Player => {
      const p = player(i, true);
      if (i === 0) return { ...p, role: "mafia", nightPick: 1 };
      if (i === 2 && doctorSaves) return { ...p, role: "doctor", nightPick: 1 };
      return { ...p, role: "citizen", ...(i === 1 ? { will: "유언" } : {}) };
    });
    return { ...base, day: 1, players, ...extra };
  }

  it("확정·탈락(피해자 유언 있음)이면 마감이 진입 + 9000 이다", () => {
    const morning = tick(nightWith(), T + NIGHT_MS, seededRandInt(1));
    expect(`${morning.phase}/${morning.morning?.eliminated}/${morning.phaseEndsAt}`).toBe(`morning/1/${T + NIGHT_MS + 9000}`);
  });

  it("쪽지까지 있으면 진입 + 11000, 구출이면 쪽지가 지워져 진입 + 5000 이다", () => {
    const withNote = tick(nightWith({ nightNote: "쪽지" }), T + NIGHT_MS, seededRandInt(1));
    expect(withNote.phaseEndsAt).toBe(T + NIGHT_MS + 11000);
    const saved = tick(nightWith({ nightNote: "쪽지" }, true), T + NIGHT_MS);
    expect(JSON.stringify(saved.morning)).toBe('{"saved":true}');
    expect("nightNote" in saved).toBe(false);
    expect(saved.phaseEndsAt).toBe(T + NIGHT_MS + 5000);
  });

  it("확정이 없는 밤(마피아 미선택)도 진입 + 5000 이다", () => {
    const s = nightWith({ nightNote: "쪽지" });
    const none: RoomState = { ...s, players: s.players.map(({ nightPick: _n, ...p }) => p) };
    expect(tick(none, T + NIGHT_MS).phaseEndsAt).toBe(T + NIGHT_MS + 5000);
  });

  it("탈락자 없는 밤은 난수 인자 없이 night → morning 을 넘겨도 예외가 없다", () => {
    const s = nightWith();
    const none: RoomState = { ...s, players: s.players.map(({ nightPick: _n, ...p }) => p) };
    expect(() => tick(none, T + NIGHT_MS)).not.toThrow();
    expect(() => tick(nightWith({}, true), T + NIGHT_MS)).not.toThrow(); // 의사 구출 — 탈락 없음
  });

  it("따라잡기: 늦게 불려도 아침 마감은 밤 마감 + 아침 길이에서 이어진다", () => {
    const caught = tick(nightWith(), T + NIGHT_MS + 9000 + 1, seededRandInt(1));
    expect(`${caught.phase}/${caught.phaseEndsAt}`).toBe(`dayAnnounce/${T + NIGHT_MS + 9000 + DAY_ANNOUNCE_MS}`);
  });
});

// ---- 13-01: 기본판 낮 분기 (결정 0072) ----
describe("기본판 낮 분기 (결정 0072)", () => {
  const T = 50_000;
  const pointed = (targets: Record<number, number>): RoomState => ({
    ...stateIn("nomination", T),
    day: 1,
    pointing: { step: "reveal", lines: Object.entries(targets).map(([seat, target]) => ({ seat: Number(seat), target })) },
  });

  it("토론 마감 → 지목: 지난 지목 값(nominate)은 모두 지워진다", () => {
    const base = { ...stateIn("discussion", T), day: 1 };
    const out = tick({ ...base, players: base.players.map((p) => ({ ...p, nominate: 1 })) }, T, seededRandInt(1));
    expect(`${out.phase}/${out.players.some((p) => "nominate" in p)}`).toBe("nomination/false");
  });

  it("지목 공개 마감(최다 한 명) → 변론, 변론자가 정해진다", () => {
    const out = tick(pointed({ 0: 2, 1: 2, 3: 2, 2: 0 }), T, seededRandInt(1));
    expect(`${out.phase}/${JSON.stringify(out.verdict)}`).toBe(`defense/${JSON.stringify({ passed: false, candidate: 2 })}`);
  });

  it("지목 공개 마감(2:2 동점)은 결선(runoff) 없이 night 으로 간다", () => {
    const out = tick(pointed({ 0: 2, 1: 2, 2: 0, 3: 0 }), T, seededRandInt(1));
    expect(`${out.phase}/${out.runoff === undefined}`).toBe("night/true");
  });

  it("산 사람이 정확히 셋인 낮 시작 발표 마감 → 토론(showdown 아님, showdown 키 없음)", () => {
    const base = stateIn("dayAnnounce", T);
    const three: RoomState = { ...base, day: 1, players: base.players.map((p) => (p.seat === 3 ? { ...p, alive: false } : p)) };
    const out = tick(three, T, seededRandInt(1));
    expect(`${out.phase}/${out.phaseEndsAt}/${Object.hasOwn(out, "showdown")}`).toBe(`discussion/${T + DISCUSSION_MS}/false`);
  });
});
