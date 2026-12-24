// 결선·마지막 3인의 차례 알약 순수 모델 시험 — UI-SPEC D·E.
// view 는 리터럴로 만든다. 시각은 인자 serverNow 로만 들어간다.
import { describe, expect, it } from "vitest";
import { RUNOFF_VOTE_MS, SHOWDOWN_POINT_MS, SHOWDOWN_TURN_MS } from "../../shared/game/phases";
import type { PublicPlayer, RoomView, RunoffView, ShowdownView } from "../../shared/protocol";
import { TURN_COPY, blockLook, blockModeOf, mapStageTop, turnCompact, turnTopLine } from "../../src/game/turnBlock";

const NAMES = ["서연", "민준", "도윤", "지호", "하윤"];
const pl = (seat: number, alive = true): PublicPlayer => ({
  seat,
  nickname: NAMES[seat]!,
  connected: true,
  isHost: seat === 0,
  ...(alive ? {} : { alive: false }),
});

interface Opts {
  mySeat?: number;
  dead?: number[];
  phase?: RoomView["phase"];
  role?: NonNullable<RoomView["me"]["role"]>;
}

function view(o: Opts = {}): RoomView {
  const v: RoomView = {
    code: "000042",
    phase: o.phase ?? "nomination",
    phaseEndsAt: null,
    phaseDurationMs: null,
    serverNow: 0,
    minPlayers: 4,
    maxPlayers: 8,
    players: NAMES.map((_, seat) => pl(seat, !(o.dead ?? []).includes(seat))),
    me: { seat: o.mySeat ?? 0, isHost: false, ...(o.role !== undefined ? { role: o.role } : {}) },
    day: { n: 1, roles: [], points: [] },
  };
  return v;
}

describe("TURN_COPY", () => {
  it("알약 문구: 마침표·느낌표 없음", () => {
    expect(TURN_COPY.count(2, 4)).toBe("2 / 4");
    expect(TURN_COPY.turnOf("민준")).toBe("민준 님 차례");
    expect(TURN_COPY.seconds(6)).toBe("6초");
    for (const s of [TURN_COPY.count(1, 2), TURN_COPY.turnOf("x"), TURN_COPY.seconds(1)]) expect(s).not.toMatch(/[.!]/);
  });
});

describe("mapStageTop — 지목 스테이지 윗변 (UI-SPEC A-1, 09.1-08)", () => {
  it("알약이 없으면 헤더 아래 그대로", () => {
    expect(mapStageTop(62, null)).toBe(62);
  });
  it("알약·막대 아랫변 + 4: 160 → 164, 압축 124 → 128", () => {
    expect(mapStageTop(62, 160)).toBe(164);
    expect(mapStageTop(62, 124)).toBe(128);
  });
  it("알약이 헤더보다 위에 있어도 헤더 아래보다 올라가지 않는다", () => {
    expect(mapStageTop(62, 40)).toBe(62);
    expect(mapStageTop(62, 58)).toBe(62);
    expect(mapStageTop(62, 59)).toBe(63);
  });
});

describe("turnCompact — 작은 폰은 압축형 (UI-SPEC A-1 표)", () => {
  it("(창 높이 − 패널 − 62) < 360 이면 압축: 360×560(패널 188) 하나", () => {
    expect(turnCompact(560, 188)).toBe(true);
  });
  it("나머지 다섯 폰은 압축이 아니다", () => {
    expect(turnCompact(640, 188)).toBe(false); // 360×640
    expect(turnCompact(664, 188)).toBe(false); // 390×664
    expect(turnCompact(932, 244)).toBe(false); // 430×932
    expect(turnCompact(844, 244)).toBe(false); // 390×844
    expect(turnCompact(874, 244)).toBe(false); // 402×874
  });
  it("경계: 스테이지 높이 360 은 압축 아님, 359 는 압축", () => {
    expect(turnCompact(62 + 188 + 360, 188)).toBe(false);
    expect(turnCompact(62 + 188 + 359, 188)).toBe(true);
  });
});

// ---- 09.1.1-14: 결선(runoff) — blockLook 에서 나오는 알약·막대·링·위 한 줄 ----
const RT = 200_000;
function runoffView(step: 0 | 1 | 2, o: { endsIn?: number; cand?: [number, number]; tally?: [number, number]; mySeat?: number; dead?: number[]; voted?: number[] } = {}): RoomView {
  const v = view({ phase: "runoff", mySeat: o.mySeat ?? 0, ...(o.dead !== undefined ? { dead: o.dead } : {}) });
  const runoff: RunoffView = { cand: o.cand ?? [2, 3], step, ...(o.voted !== undefined ? { voted: o.voted } : {}), ...(o.tally !== undefined ? { tally: o.tally } : {}) };
  return { ...v, phaseEndsAt: RT + (o.endsIn ?? RUNOFF_VOTE_MS), phaseDurationMs: step === 1 ? RUNOFF_VOTE_MS : 1000, day: { ...v.day!, runoff } };
}

describe("blockModeOf — 알약 부품이 그릴 모드", () => {
  it("결선 + day.runoff → runoff, 그 밖은 null", () => {
    expect(blockModeOf(runoffView(1))).toBe("runoff");
    const noRunoff = { ...runoffView(1), day: { n: 1, roles: [] } } as RoomView;
    expect(blockModeOf(noRunoff)).toBeNull();
    expect(blockModeOf(view({ phase: "discussion" }))).toBeNull();
  });
  it("동시 지목·최후 변론·생사 투표에는 차례가 없어 알약도 위 한 줄도 없다", () => {
    for (const phase of ["nomination", "defense", "verdict", "execution"] as const) {
      expect(blockModeOf(view({ phase }))).toBeNull();
      expect(blockLook(view({ phase }), RT)).toBeNull();
      expect(turnTopLine(view({ phase }))).toBeNull();
    }
  });
});

describe("blockLook — 결선 (UI-SPEC D-1·D-3)", () => {
  it("앞머리(step 0): gather, 알약 없음, 위 한 줄 '동점이에요'", () => {
    const v = runoffView(0, { endsIn: 1000 });
    const look = blockLook(v, RT)!;
    expect(look).toMatchObject({ mode: "runoff", stage: "gather", no: 0, myTurn: false });
    expect(turnTopLine(v)).toBe("동점이에요");
  });
  it("투표(step 1): turn, 서버 endsAt 기준 올림 초·비율, 항상 calm", () => {
    const at = (remaining: number) => blockLook(runoffView(1, { endsIn: RUNOFF_VOTE_MS }), RT + RUNOFF_VOTE_MS - remaining)!;
    expect(at(5_000)).toMatchObject({ mode: "runoff", stage: "turn", seconds: 5, totalMs: RUNOFF_VOTE_MS, tone: "calm" });
    expect(at(5_000).ratio).toBe(1);
    // 시계 어긋남으로 남은 시간이 투표 창보다 길게 읽혀도 알약은 '6초' 를 보이지 않는다(E2E 360×560 에서 본 첫 프레임)
    expect(at(5_040)).toMatchObject({ seconds: 5, remainingMs: RUNOFF_VOTE_MS });
    expect(at(2_500)).toMatchObject({ seconds: 3, tone: "calm" });
    expect(at(2_500).ratio).toBeCloseTo(0.5, 6);
    expect(at(1)).toMatchObject({ seconds: 1, tone: "calm" });
    expect(at(0)).toMatchObject({ seconds: 0, tone: "calm", remainingMs: 0 });
    for (let r = 0; r <= RUNOFF_VOTE_MS; r += 111) expect(at(r).tone).toBe("calm");
    expect(turnTopLine(runoffView(1))).toBeNull();
  });
  it("결과(step 2): end, 알약 없음. 많이 받은 사람이 있으면 '{이름} 님 {k}표', 아니면 '또 동점이에요'", () => {
    const win0 = runoffView(2, { tally: [3, 1] });
    expect(blockLook(win0, RT)).toMatchObject({ mode: "runoff", stage: "end" });
    expect(turnTopLine(win0)).toBe("도윤 님 3표");
    expect(turnTopLine(runoffView(2, { tally: [1, 2] }))).toBe("지호 님 2표");
    expect(turnTopLine(runoffView(2, { tally: [2, 2] }))).toBe("또 동점이에요");
    expect(turnTopLine(runoffView(2, { tally: [0, 0] }))).toBe("또 동점이에요");
  });
  it("결과인데 tally 가 아직 없으면 위 한 줄 없음(null)", () => {
    expect(turnTopLine(runoffView(2))).toBeNull();
  });
  it("역할·spectate 를 읽지 않는다", () => {
    const snap = (o: Opts) => JSON.stringify([blockLook({ ...runoffView(1), ...(o.role !== undefined ? { me: { seat: 0, isHost: false, role: o.role } } : {}) } as RoomView, RT + 1_000), turnTopLine(runoffView(2, { tally: [2, 1] }))]);
    expect(snap({ role: "mafia" })).toBe(snap({}));
  });
});

describe("TURN_COPY — 결선 문구 (UI-SPEC Copywriting Contract 원문)", () => {
  it("원문 그대로, 마침표·느낌표 없음", () => {
    expect(TURN_COPY.tie).toBe("동점이에요");
    expect(TURN_COPY.runoffPill).toBe("결선");
    expect(TURN_COPY.runoffWait).toBe("결과를 기다려요");
    expect(TURN_COPY.runoffPick).toBe("둘 중 한 명을 눌러요");
    expect(TURN_COPY.runoffVotes("민준", 3)).toBe("민준 님 3표");
    expect(TURN_COPY.runoffTie).toBe("또 동점이에요");
    for (const s of [TURN_COPY.tie, TURN_COPY.runoffPill, TURN_COPY.runoffWait, TURN_COPY.runoffPick, TURN_COPY.runoffTie]) expect(s).not.toMatch(/[.!]/);
  });
});

// ---- 09.1.1-15: 마지막 3인 — blockModeOf·blockLook 의 speak/point (UI-SPEC E-1) ----
const ST = 300_000;
function showdownView(sd: ShowdownView, o: { mySeat?: number; dead?: number[] } = {}): RoomView {
  const v = view({ phase: "showdown", mySeat: o.mySeat ?? 0, dead: o.dead ?? [1, 4] });
  return { ...v, day: { ...v.day!, showdown: sd } };
}
const SORDER = [0, 2, 3];

describe("blockModeOf·blockLook — 마지막 3인 (speak/point)", () => {
  it("한마디 차례(i 0..2)는 speak, 동시 지목(i 3)은 point, 모이기는 speak(gather)·공개는 point(end) — 알약 없음", () => {
    expect(blockModeOf(showdownView({ order: SORDER, i: 0, endsAt: ST + SHOWDOWN_TURN_MS }))).toBe("speak");
    expect(blockModeOf(showdownView({ order: SORDER, i: 3, endsAt: ST + SHOWDOWN_POINT_MS }))).toBe("point");
    expect(blockLook(showdownView({ order: SORDER, i: -1 }), ST)).toMatchObject({ mode: "speak", stage: "gather" });
    expect(blockLook(showdownView({ order: SORDER, i: 4, points: [] }), ST)).toMatchObject({ mode: "point", stage: "end" });
  });
  it("speak: 번호 i+1 / 3, 좌석·이름, 올림 초, 비율 = 남은 / SHOWDOWN_TURN_MS", () => {
    const look = blockLook(showdownView({ order: SORDER, i: 1, endsAt: ST + SHOWDOWN_TURN_MS }), ST + 2_500)!;
    expect(look).toMatchObject({ mode: "speak", stage: "turn", no: 2, total: 3, seat: 2, name: "도윤", seconds: 6, totalMs: SHOWDOWN_TURN_MS, tone: "calm" });
    expect(look.ratio).toBeCloseTo(5_500 / SHOWDOWN_TURN_MS, 5);
  });
  it("speak 남은 5초 이하는 모든 사람에게 진홍(urgent), 내 차례만이 아니다", () => {
    const sd: ShowdownView = { order: SORDER, i: 1, endsAt: ST + SHOWDOWN_TURN_MS };
    expect(blockLook(showdownView(sd, { mySeat: 0 }), ST + 3_100)!.tone).toBe("urgent");
    expect(blockLook(showdownView(sd, { mySeat: 2 }), ST + 3_100)!.tone).toBe("urgent");
    expect(blockLook(showdownView(sd, { mySeat: 0 }), ST + 2_900)!.tone).toBe("calm");
  });
  it("speak 남은 시간은 차례 길이로 자른다(시계가 어긋나도 9초가 보이지 않는다)", () => {
    const look = blockLook(showdownView({ order: SORDER, i: 0, endsAt: ST + SHOWDOWN_TURN_MS }), ST - 400)!;
    expect(look.seconds).toBe(8);
  });
  it("speak 확정 뒤 사이(doneAt)는 stage done 이고 그 순간 값에서 멈춘다, 시간 초과(skip)는 0초", () => {
    const done = blockLook(showdownView({ order: SORDER, i: 0, endsAt: ST + SHOWDOWN_TURN_MS, doneAt: ST + 3_000, word: "저는 아니에요" }), ST + 3_500)!;
    expect(done).toMatchObject({ stage: "done", mode: "speak", seconds: 5 });
    const skip = blockLook(showdownView({ order: SORDER, i: 0, endsAt: ST + SHOWDOWN_TURN_MS, doneAt: ST + SHOWDOWN_TURN_MS, skip: true }), ST + SHOWDOWN_TURN_MS + 100)!;
    expect(skip).toMatchObject({ stage: "done", seconds: 0, remainingMs: 0 });
  });
  it("speak myTurn 은 내 미확정 차례에만", () => {
    const sd: ShowdownView = { order: SORDER, i: 1, endsAt: ST + SHOWDOWN_TURN_MS };
    expect(blockLook(showdownView(sd, { mySeat: 2 }), ST)!.myTurn).toBe(true);
    expect(blockLook(showdownView(sd, { mySeat: 0 }), ST)!.myTurn).toBe(false);
  });
  it("point: 번호 0, 초는 SHOWDOWN_POINT_MS 로 자르고 tone 은 timerTone 한 호출", () => {
    const sd: ShowdownView = { order: SORDER, i: 3, endsAt: ST + SHOWDOWN_POINT_MS, voted: [] };
    expect(blockLook(showdownView(sd), ST - 300)).toMatchObject({ mode: "point", stage: "turn", no: 0, seconds: 8, totalMs: SHOWDOWN_POINT_MS, tone: "calm" });
    expect(blockLook(showdownView(sd), ST + 4_000)).toMatchObject({ seconds: 4, tone: "urgent" });
  });
});

describe("turnTopLine — 마지막 3인 위 한 줄 (UI-SPEC E-1)", () => {
  it("모이는 중에만 '마지막 셋이에요', 한마디·지목·공개에는 없다", () => {
    expect(turnTopLine(showdownView({ order: SORDER, i: -1 }))).toBe("마지막 셋이에요");
    expect(turnTopLine(showdownView({ order: SORDER, i: 0, endsAt: ST + 8000 }))).toBeNull();
    expect(turnTopLine(showdownView({ order: SORDER, i: 0, endsAt: ST + 8000, doneAt: ST + 1000, word: "글" }))).toBeNull();
    expect(turnTopLine(showdownView({ order: SORDER, i: 3, endsAt: ST + 8000 }))).toBeNull();
    expect(turnTopLine(showdownView({ order: SORDER, i: 4, points: [] }))).toBeNull();
  });
});

describe("TURN_COPY — 마지막 3인 알약 글 (UI-SPEC Copywriting Contract 원문)", () => {
  it("지목 알약 조각은 showdownView 의 SHOWDOWN_COPY 와 같다", () => {
    expect(TURN_COPY.count(2, 3)).toBe("2 / 3");
  });
});
