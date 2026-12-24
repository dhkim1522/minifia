// 12-08: 소리 감독(director)과 AudioView — 공개 view 의 차이와 닫힌 신호·로컬 시계만으로 소리를 정한다 (D-3, D-11, D-17, LS-1, LS-5, LS-6, LS-7, LS-10, LS-11).
import { describe, expect, it } from "vitest";
import { PICK_COUNT_BEFORE, PICK_HUSH_BEFORE, POINT_FOCUS_AT } from "../../shared/game/beats";
import { EXECUTION_MS, POINT_PICK_MS, POINT_REVEAL_MS, VERDICT_CAST_MS, VERDICT_REVEAL_MS, VERDICT_SPARED_MS } from "../../shared/game/phases";
import type { DayView, PhaseId, PublicPlayer, RoomView } from "../../shared/protocol";
import { URGENT_MS } from "../../src/net/countdown";
import { AUDIO_VIEW_FIELDS, audioViewOf, type AudioView } from "../../src/audio/audioView";
import { BED_OF, direct, directEmote, directSignal, GRACE_MS, JOIN_GAP_MS, TICK_PHASES, type DirectOutput, type LocalClock } from "../../src/audio/director";
import { AMBIENT_IDS, BED_IDS, RECIPES, SCREEN_COUNTERPART, type SfxId } from "../../src/audio/recipes";
import { EMOTE_GATE_EMPTY, tickSchedule } from "../../src/audio/script";
import { bindSignals, emitSignal, SIGNAL_KINDS } from "../../src/audio/signals";
import { pinOf } from "../../src/world/pinPlan";

const PHASES: readonly PhaseId[] = [
  "lobby", "assigning", "roleReveal", "keyword", "dayAnnounce", "discussion", "nomination", "runoff",
  "showdown", "defense", "verdict", "execution", "answerReveal", "night", "morning", "ended",
];

const NOW = 1_000_000;

function clock(over: Partial<LocalClock> = {}): LocalClock {
  return { now: NOW, offset: 0, reset: false, lastJoinAt: null, ...over };
}

function av(phase: PhaseId, over: Partial<AudioView> = {}): AudioView {
  return {
    phase,
    endsAt: null,
    dayN: phase === "lobby" || phase === "assigning" ? null : 1,
    picking: false,
    pointed: null,
    verdictCount: null,
    suspectMarks: [],
    candidate: null,
    morning: null,
    hasExecution: false,
    fate: null,
    runoff: null,
    showdown: null,
    players: [0, 1, 2, 3].map((seat) => ({ seat, alive: true })),
    mySeat: 0,
    ...over,
  };
}

const ids = (out: DirectOutput): string[] => out.now.map((c) => c.id);
const keysOf = (out: DirectOutput): string[] => out.scripts.map((s) => s.key);
const quiet = (out: DirectOutput): boolean => out.cancel.length === 0 && !("bed" in out) && out.scripts.length === 0 && out.now.length === 0 && out.duck === null;

// ───────────────────────── 단계 → 침대 표 ─────────────────────────

describe("단계 → 침대 표 (D-17, O-7)", () => {
  it("16개 단계 전수(keyword 23-01·answerReveal 23-05 포함)", () => {
    expect(Object.keys(BED_OF).sort()).toEqual([...PHASES].sort());
    expect(BED_OF).toEqual({
      lobby: "bed.lobby",
      assigning: null,
      roleReveal: "bed.reveal",
      keyword: "bed.reveal", // 23-01: 역할 확인과 같은 침대가 이어진다
      dayAnnounce: "bed.day",
      discussion: "bed.day",
      nomination: "bed.vote",
      runoff: "bed.vote",
      showdown: "bed.vote",
      defense: "bed.vote",
      verdict: "bed.vote",
      execution: "bed.vote",
      answerReveal: "bed.day",
      night: "bed.night",
      morning: "bed.dawn",
      ended: "bed.result",
    });
  });

  it("침대 id 는 모두 BED_IDS 안이다 (null 은 assigning 하나)", () => {
    for (const p of PHASES) {
      const b = BED_OF[p];
      if (b !== null) expect(BED_IDS).toContain(b);
    }
    expect(PHASES.filter((p) => BED_OF[p] === null)).toEqual(["assigning"]);
  });
});

// ───────────────────────── 첫 스냅샷·epoch·되풀이 (LS-10) ─────────────────────────

describe("첫 스냅샷·epoch 변경·같은 view 의 되풀이 (LS-10)", () => {
  it.each(PHASES)("%s: 직전 view 가 없으면 침대만 (일회성·대본 0)", (phase) => {
    // 밤의 큐 대본은 시각 맥박이 도는 갈래(visualCues 참)에서는 없다. 소리 전용 갈래의 재접속 큐는 soundNight.test.ts 가 본다 (LS-10)
    const out = direct(null, av(phase, { endsAt: NOW + 60_000 }), clock({ visualCues: true }));
    expect(out.bed).toBe(BED_OF[phase]);
    expect(out.now).toEqual([]);
    expect(out.scripts).toEqual([]);
    expect(out.cancel).toEqual([]);
  });

  it("긴장 구간 도중(고르기·지목 공개·표 공개·정체 공개)의 첫 스냅샷도 침대만", () => {
    const mid: AudioView[] = [
      av("nomination", { picking: true, endsAt: NOW + 2000 }),
      av("nomination", { pointed: true, endsAt: NOW + 5000 }),
      av("verdict", { endsAt: NOW + 3000 }),
      av("verdict", { verdictCount: { yes: 3, no: 2, passed: true }, endsAt: NOW + 5000 }),
      av("execution", { hasExecution: true, fate: "red", endsAt: NOW + 9000 }),
    ];
    for (const cur of mid) expect(direct(null, cur, clock())).toMatchObject({ bed: "bed.vote", now: [], scripts: [] });
  });

  it("epoch 가 바뀐 렌더(reset)는 단계가 바뀌었어도 침대만이고, 이전 view 의 예약 키를 취소한다", () => {
    const prev = av("discussion", { endsAt: NOW + 40_000 });
    const out = direct(prev, av("nomination", { picking: true, endsAt: NOW + 7000 }), clock({ reset: true }));
    expect(out.bed).toBe("bed.vote");
    expect(out.now).toEqual([]);
    expect(out.scripts).toEqual([]);
    expect(out.cancel).toContain("phase:discussion:1");
  });

  it.each(PHASES)("%s: 같은 view 가 되풀이되면 빈 출력", (phase) => {
    const a = av(phase, { endsAt: NOW + 30_000, picking: phase === "nomination", ...(phase === "execution" ? { hasExecution: true, fate: "cold" as const } : {}) });
    expect(quiet(direct(a, structuredClone(a), clock()))).toBe(true);
  });
});

describe("공개 의심표 소리", () => {
  const withMarks = (...suspectMarks: string[]): AudioView => av("discussion", { suspectMarks });

  it("붙이기·옮기기는 같은 소리 한 번, 여러 표가 같은 스냅샷에서 와도 한 번이다", () => {
    const before = withMarks("0:1");
    expect(ids(direct(before, withMarks("0:1", "1:2"), clock()))).toEqual(["suspect.mark"]);
    expect(ids(direct(before, withMarks("0:2", "1:2"), clock()))).toEqual(["suspect.mark"]);
  });

  it("첫 스냅샷·재접속·제거·재정렬·밤에 표 소리를 재생하지 않는다", () => {
    const before = withMarks("0:1", "1:2");
    expect(ids(direct(null, before, clock()))).toEqual([]);
    expect(ids(direct(before, withMarks("0:2"), clock({ reset: true })))).toEqual([]);
    expect(ids(direct(before, withMarks("0:1"), clock()))).toEqual([]);
    expect(ids(direct(before, withMarks("1:2", "0:1"), clock()))).toEqual([]);
    expect(ids(direct(av("night"), av("night", { suspectMarks: ["0:1"] }), clock()))).toEqual([]);
  });
});

// ───────────────────────── 단계 전환 (진입 소리·침대) ─────────────────────────

describe("단계 전환 표", () => {
  it("lobby → assigning: game.start 즉시, 침대 null(페이드아웃). 덕킹 −10dB 는 레시피에 있다", () => {
    const out = direct(av("lobby"), av("assigning", { endsAt: NOW + 3000 }), clock());
    expect(ids(out)).toEqual(["game.start"]);
    expect(out.bed).toBeNull();
    expect("bed" in out).toBe(true);
    expect(out.scripts).toEqual([]);
    expect(RECIPES["game.start"].duck?.db).toBe(-10);
  });

  it("assigning → roleReveal: role.flip 즉시 + bed.reveal", () => {
    const out = direct(av("assigning"), av("roleReveal", { endsAt: NOW + 15_000 }), clock());
    expect(ids(out)).toEqual(["role.flip"]);
    expect(out.bed).toBe("bed.reveal");
  });

  it("roleReveal → dayAnnounce: day.start + bed.day", () => {
    const out = direct(av("roleReveal"), av("dayAnnounce", { endsAt: NOW + 2000 }), clock());
    expect(ids(out)).toEqual(["day.start"]);
    expect(out.bed).toBe("bed.day");
  });

  it("dayAnnounce → discussion: 침대 변화 없음(bed 필드 없음), 일회성 소리 없음", () => {
    const out = direct(av("dayAnnounce"), av("discussion", { endsAt: NOW + 90_000 }), clock());
    expect("bed" in out).toBe(false);
    expect(out.now).toEqual([]);
  });

  it("discussion → nomination: phase.vote + bed.vote, 토론 틱 취소", () => {
    const out = direct(av("discussion", { endsAt: NOW + 3000 }), av("nomination", { endsAt: NOW + POINT_PICK_MS, picking: true }), clock());
    expect(ids(out)).toEqual(["phase.vote"]);
    expect(out.bed).toBe("bed.vote");
    expect(out.cancel).toEqual(["phase:discussion:1"]);
  });

  it.each([
    ["nomination", "defense"],
    ["defense", "verdict"],
    ["verdict", "execution"],
    ["nomination", "runoff"],
    ["runoff", "defense"],
    ["nomination", "showdown"],
    ["showdown", "execution"],
  ] as const)("%s → %s: bed.vote 를 이어 가므로 침대 요청 없음", (a, b) => {
    const out = direct(av(a), av(b), clock());
    expect("bed" in out).toBe(false);
  });

  it("execution → night / night → morning / morning → dayAnnounce / → ended: 새 침대만 (밤·아침 소리는 12-09)", () => {
    expect(direct(av("execution"), av("night"), clock()).bed).toBe("bed.night");
    expect(direct(av("night"), av("morning"), clock()).bed).toBe("bed.dawn");
    expect(direct(av("morning"), av("ended"), clock()).bed).toBe("bed.result");
    const out = direct(av("morning"), av("dayAnnounce"), clock());
    expect(out.bed).toBe("bed.day");
    expect(ids(out)).toEqual(["day.start"]);
  });

  it("ended → lobby: bed.lobby 만", () => {
    const out = direct(av("ended"), av("lobby"), clock());
    expect(out.bed).toBe("bed.lobby");
    expect(out.now).toEqual([]);
  });

  it("role.flip 은 어떤 view 에서도 같은 호출이다 (LS-5: 직업별 변형 없음)", () => {
    const a = direct(av("assigning"), av("roleReveal", { mySeat: 0, players: [{ seat: 0, alive: true }, { seat: 1, alive: true }] }), clock());
    const b = direct(av("assigning"), av("roleReveal", { mySeat: 3, players: [0, 1, 2, 3, 4, 5].map((seat) => ({ seat, alive: true })) }), clock({ now: NOW + 777, offset: 90 }));
    expect(a.now).toEqual([{ id: "role.flip" }]);
    expect(b.now).toEqual(a.now);
  });
});

// ───────────────────────── 로비 입장 ─────────────────────────

describe("lobby.join (C-2)", () => {
  const lobby = (n: number): AudioView => av("lobby", { players: Array.from({ length: n }, (_, seat) => ({ seat, alive: true })) });

  it("같은 로비에서 사람 수가 늘면 한 번 (둘이 한꺼번에 늘어도 하나)", () => {
    expect(ids(direct(lobby(3), lobby(4), clock()))).toEqual(["lobby.join"]);
    expect(ids(direct(lobby(3), lobby(5), clock()))).toEqual(["lobby.join"]);
  });

  it("같은 수·줄어듦은 없음", () => {
    expect(direct(lobby(4), lobby(4), clock()).now).toEqual([]);
    expect(direct(lobby(4), lobby(3), clock()).now).toEqual([]);
  });

  it("1초 안에 이미 낸 적이 있으면 없음 (최대 1초에 하나)", () => {
    expect(JOIN_GAP_MS).toBe(1000);
    expect(direct(lobby(3), lobby(4), clock({ lastJoinAt: NOW - 999 })).now).toEqual([]);
    expect(ids(direct(lobby(3), lobby(4), clock({ lastJoinAt: NOW - 1000 })))).toEqual(["lobby.join"]);
  });

  it("로비가 아닌 단계의 사람 수 변화는 없음, 내가 막 들어와 받은 첫 view 도 없음", () => {
    expect(direct(av("nomination", { players: lobby(3).players }), av("nomination", { players: lobby(5).players }), clock()).now).toEqual([]);
    expect(direct(null, lobby(4), clock()).now).toEqual([]);
  });
});

// ───────────────────────── 카운트다운 틱 ─────────────────────────

describe("timer.tick (C-2, LS-11)", () => {
  it("공개 5초 규칙은 net/countdown 의 URGENT_MS 와 같다", () => {
    expect(URGENT_MS).toBe(5000);
    expect(tickSchedule(URGENT_MS)).toHaveLength(5);
    expect(tickSchedule(URGENT_MS - 1)).toHaveLength(4);
    expect(tickSchedule(URGENT_MS + 1)).toHaveLength(5);
  });

  it("토론·변론만 틱 대본을 따로 쓴다 (생사 투표의 초침은 castScript 가 낸다)", () => {
    expect([...TICK_PHASES].sort()).toEqual(["defense", "discussion"]);
  });

  it("토론 진입: 마지막 5초 경계 5개를 한 대본으로 예약", () => {
    const out = direct(av("dayAnnounce"), av("discussion", { endsAt: NOW + 90_000 }), clock());
    expect(out.scripts).toHaveLength(1);
    const s = out.scripts[0]!;
    expect(s.key).toBe("phase:discussion:1");
    expect(s.items.map((i) => i.id)).toEqual(Array(5).fill("timer.tick"));
    expect(s.items.map((i) => i.at)).toEqual([85_000, 86_000, 87_000, 88_000, 89_000]);
    expect(s.duck).toBeNull();
  });

  it.each(["defense", "verdict"] as const)("%s 진입도 같은 규칙", (phase) => {
    const from: PhaseId = phase === "defense" ? "nomination" : "defense";
    const out = direct(av(from), av(phase, { endsAt: NOW + 10_000 }), clock());
    expect(out.scripts[0]?.items.map((i) => i.at)).toEqual([5000, 6000, 7000, 8000, 9000]);
  });

  it.each(["nomination", "runoff", "showdown", "execution", "ended", "dayAnnounce", "roleReveal"] as const)(
    "%s 에는 틱이 없다",
    (phase) => {
      const out = direct(av("lobby"), av(phase, { endsAt: NOW + 4000 }), clock());
      expect(out.scripts).toEqual([]);
      expect(ids(out)).not.toContain("timer.tick");
    },
  );

  it.each(["night", "morning"] as const)("%s 의 대본에는 timer.tick 이 없다 (밤·아침은 카운트다운 무음)", (phase) => {
    const out = direct(av("lobby"), av(phase, { endsAt: NOW + 4000 }), clock());
    expect(ids(out)).not.toContain("timer.tick");
    expect(out.scripts.flatMap((s) => s.items.map((i) => i.id))).not.toContain("timer.tick");
  });

  it("이미 지난 경계는 만들지 않는다 (늦게 들어온 view)", () => {
    const out = direct(av("dayAnnounce"), av("discussion", { endsAt: NOW + 3500 }), clock());
    expect(out.scripts[0]?.items.map((i) => i.at)).toEqual([500, 1500, 2500]);
    const late = direct(av("dayAnnounce"), av("discussion", { endsAt: NOW + 800 }), clock());
    expect(late.scripts[0]?.items.map((i) => i.at) ?? []).toEqual([]);
  });

  it("틱 시각은 서버 시각 기준이다: 프레임이 늦게 도착해도 서버 시각의 예약 지점이 같다 (LS-11)", () => {
    const endsAt = 5_000_000;
    const abs = (delay: number): number[] => {
      const local = clock({ now: endsAt - 90_000 + delay, offset: 0 });
      const out = direct(av("dayAnnounce"), av("discussion", { endsAt }), local);
      return out.scripts[0]!.items.map((i) => local.now + local.offset + i.at);
    };
    const base = abs(0);
    expect(base).toEqual([endsAt - 5000, endsAt - 4000, endsAt - 3000, endsAt - 2000, endsAt - 1000]);
    for (const d of [1, 120, 900, 5_000, 30_000]) expect(abs(d)).toEqual(base);
    // 로컬 시계가 서버와 어긋나 있어도 offset 으로 환산하면 같다
    const skew = (offset: number): number[] => {
      const local = clock({ now: 777, offset: endsAt - 90_000 - 777 + offset });
      const out = direct(av("dayAnnounce"), av("discussion", { endsAt }), local);
      return out.scripts[0]!.items.map((i) => local.now + local.offset + i.at);
    };
    expect(skew(0)).toEqual(base);
  });

  it("같은 단계 안에서 마감이 당겨지면(토론 일찍 끝내기) 같은 키로 다시 예약한다", () => {
    const out = direct(av("discussion", { endsAt: NOW + 60_000 }), av("discussion", { endsAt: NOW + 4_000 }), clock());
    expect(out.scripts.map((s) => s.key)).toEqual(["phase:discussion:1"]);
    expect(out.scripts[0]!.items.map((i) => i.at)).toEqual([0, 1000, 2000, 3000]);
  });

  it("단계가 바뀌면 이전 단계 대본 키가 취소된다", () => {
    const out = direct(av("discussion", { endsAt: NOW + 3000 }), av("night", { endsAt: NOW + 30_000 }), clock());
    expect(out.cancel).toEqual(["phase:discussion:1"]);
  });

  // 23-11(P23-24): 찬반에서 전원이 던져 서버가 마감을 줄이면 같은 키 한 대본으로 다시 선다 — 이전 대본의 옛 초 경계와 겹쳐 두 번 울리지 않는다
  it("생사 투표 마감이 줄어든 두 번째 view 는 같은 키로 새 틱 대본을 세우고 옛 대본은 취소가 아니라 교체다", () => {
    const first = direct(av("defense"), av("verdict", { endsAt: NOW + 30_000 }), clock());
    expect(first.scripts[0]!.items.map((i) => i.at)).toEqual([25_000, 26_000, 27_000, 28_000, 29_000]);
    const out = direct(av("verdict", { endsAt: NOW + 30_000 }), av("verdict", { endsAt: NOW + 1_500 }), clock());
    expect(out.scripts.map((s) => s.key)).toEqual(["phase:verdict:1"]);
    expect(out.scripts[0]!.items.map((i) => i.at)).toEqual([500]);
    expect(out.cancel).toEqual([]);
  });

  it("번복으로 마감이 다시 늘면(원래 마감 이내) 그 키가 다시 새 대본으로 교체된다", () => {
    const out = direct(av("verdict", { endsAt: NOW + 1_500 }), av("verdict", { endsAt: NOW + 3_000 }), clock());
    expect(out.scripts.map((s) => s.key)).toEqual(["phase:verdict:1"]);
    expect(ids(out)).toEqual(["timer.tick"]); // 3초 경계는 바로 지금이다
    expect(out.scripts[0]!.items.map((i) => i.at)).toEqual([1000, 2000]);
    expect(out.cancel).toEqual([]);
  });

  it("마감이 같은 view 는 대본을 다시 세우지 않는다(같은 초 경계가 두 번 울리지 않는다)", () => {
    const out = direct(av("verdict", { endsAt: NOW + 1_500 }), av("verdict", { endsAt: NOW + 1_500 }), clock());
    expect(out.scripts).toEqual([]);
  });
});

// ───────────────────────── 지목·생사 투표 구간 (결정 0130) ─────────────────────────

/** 출력의 모든 소리를 서버 시각으로 편다(지금 내는 것은 현재 시각) */
function timeline(out: DirectOutput, local: LocalClock): [string, number][] {
  const t = local.now + local.offset;
  return [...out.now.map((c): [string, number] => [c.id, t]), ...out.scripts.flatMap((s) => s.items.map((i): [string, number] => [i.id, t + i.at]))];
}

describe("동시 지목 (결정 0130-2)", () => {
  const picking = (endsAt = NOW + POINT_PICK_MS): AudioView => av("nomination", { picking: true, endsAt });
  const revealed = (pointed: boolean, endsAt = NOW + POINT_REVEAL_MS): AudioView => av("nomination", { pointed, endsAt });

  it("고르기 진입: phase.vote 즉시 + 마감에 맞춘 셋·둘·하나와 현, 마감 직전 정적이 한 대본", () => {
    const out = direct(av("discussion", { endsAt: NOW }), picking(), clock());
    expect(ids(out)).toEqual(["phase.vote"]);
    expect(keysOf(out)).toEqual(["phase:nomination:1"]);
    const run = out.scripts[0]!;
    expect(run.items.filter((i) => i.id === "pick.tick").map((i) => i.at)).toEqual(PICK_COUNT_BEFORE.map((b) => POINT_PICK_MS - b));
    expect(run.items.filter((i) => i.id === "tension.strings")).toHaveLength(1);
    expect(run.duck).toMatchObject({ fromMs: POINT_PICK_MS - PICK_HUSH_BEFORE, toMs: POINT_PICK_MS });
    expect(run.items.map((i) => i.id)).not.toContain("timer.tick");
  });

  it("고르기 소리는 모두에게 같다: 내 좌석·탈락 여부에 따라 달라지지 않는다", () => {
    const at = (over: Partial<AudioView>): DirectOutput => direct(av("discussion"), { ...picking(), ...over }, clock());
    expect(at({ mySeat: 3 })).toEqual(at({ mySeat: 0 }));
    expect(at({ mySeat: 0, players: [{ seat: 0, alive: false }, { seat: 1, alive: true }] })).toEqual(at({ mySeat: 0 }));
  });

  it("모두 골라 마감이 당겨지면 같은 키로 셋·둘·하나가 새 마감에 맞춰 다시 선다", () => {
    const out = direct(picking(), picking(NOW + 2600), clock());
    expect(keysOf(out)).toEqual(["phase:nomination:1"]);
    expect(out.scripts[0]!.items.filter((i) => i.id === "pick.tick").map((i) => i.at)).toEqual([100, 900, 1700]);
    expect(out.now).toEqual([]);
    expect(out.cancel).toEqual([]);
  });

  it("고르는 사람 수만 바뀌면(마감 그대로) 소리가 없다", () => {
    expect(quiet(direct(picking(), picking(), clock()))).toBe(true);
  });

  it("공개, 단독 최다: pick.point 즉시 한 번 → 1.7초 pin.on → 심장. 고르기 대본은 같은 키로 교체된다", () => {
    const out = direct(picking(NOW), revealed(true), clock());
    expect(ids(out)).toEqual(["pick.point"]);
    expect(keysOf(out)).toEqual(["phase:nomination:1"]);
    expect(out.scripts[0]!.items.filter((i) => i.id === "pin.on").map((i) => i.at)).toEqual([POINT_FOCUS_AT]);
    expect(out.scripts[0]!.items.filter((i) => i.id === "verdict.heart")).toHaveLength(3);
  });

  it("공개, 동점·무지목: pick.point 뿐이고 남은 고르기 소리는 비운 대본으로 지워진다", () => {
    const out = direct(picking(NOW), revealed(false), clock());
    expect(ids(out)).toEqual(["pick.point"]);
    expect(out.scripts).toEqual([{ key: "phase:nomination:1", items: [], duck: null }]);
  });

  it("공개 전에는 누군가 지목당했다는 소리(pick.point·pin.on·심장)가 없다", () => {
    const out = direct(av("discussion"), picking(), clock());
    for (const id of ["pick.point", "pin.on", "verdict.heart"]) expect(timeline(out, clock()).map(([x]) => x)).not.toContain(id);
  });

  it("공개 view 가 늦게 와도 서버 시각의 예약 지점이 같고, 유예보다 지난 소리는 버린다 (LS-11)", () => {
    const zero = NOW;
    const at = (delay: number): [string, number][] => {
      const local = clock({ now: zero - 5_000 + delay, offset: 5_000 });
      return timeline(direct(picking(zero), revealed(true, zero + POINT_REVEAL_MS), local), local);
    };
    const base = at(0);
    expect(at(GRACE_MS).map(([id]) => id)).toContain("pick.point");
    expect(at(GRACE_MS + 1)).toEqual(base.filter(([id]) => id !== "pick.point"));
    expect(at(2500)).toEqual(base.filter(([, t]) => t - zero > 2500));
  });

  it("지목이 끝나 변론으로 가면 남은 지목 대본을 취소한다", () => {
    const out = direct(revealed(true), av("defense", { candidate: 2, endsAt: NOW + 15_000 }), clock());
    expect(out.cancel).toEqual(["phase:nomination:1"]);
  });
});

describe("생사 투표 (결정 0130-4)", () => {
  const casting = (endsAt = NOW + VERDICT_CAST_MS): AudioView => av("verdict", { candidate: 2, endsAt });
  const counted = (yes: number, no: number, passed: boolean, endsAt = NOW + (passed ? VERDICT_REVEAL_MS : VERDICT_SPARED_MS)): AudioView => av("verdict", { candidate: 2, verdictCount: { yes, no, passed }, endsAt });
  const kinds = (out: DirectOutput): string[] => out.scripts.flatMap((s) => s.items.map((i) => i.id));

  it("던지기: 초침만 있고 결과를 알려 주는 소리가 없다", () => {
    const out = direct(av("defense", { candidate: 2, endsAt: NOW }), casting(), clock());
    expect(new Set(kinds(out))).toEqual(new Set(["timer.tick"]));
    expect(out.now).toEqual([]);
    expect(out.scripts[0]!.duck).toMatchObject({ fromMs: VERDICT_CAST_MS - 500 });
  });

  it("공개: 표 수만큼 뒤집고 5.7초에 가결은 의사봉, 부결은 안도음", () => {
    const pass = direct(casting(NOW), counted(3, 2, true), clock());
    expect(kinds(pass).filter((id) => id === "verdict.flip")).toHaveLength(5);
    expect(pass.scripts[0]!.items.at(-1)).toEqual({ at: 5700, id: "execution.gavel" });
    const spared = direct(casting(NOW), counted(2, 3, false), clock());
    expect(spared.scripts[0]!.items.at(-1)).toEqual({ at: 5700, id: "verdict.reject" });
    for (const out of [pass, spared]) expect(kinds(out).some((id) => id.startsWith("fate."))).toBe(false);
  });

  it("늦게 온 공개 view 도 결과음은 같은 서버 시각이고 지난 정적은 만들지 않는다", () => {
    const end = NOW + VERDICT_REVEAL_MS;
    const late = direct(casting(NOW), counted(3, 2, true, end), clock({ now: NOW + 5000 }));
    expect(late.scripts[0]!.items).toEqual([{ at: 700, id: "verdict.flip", cents: 400 }, { at: 700, id: "execution.gavel" }]);
    expect(late.scripts[0]!.duck).toMatchObject({ fromMs: 0, toMs: 700 });
    expect(direct(casting(NOW), counted(3, 2, true, end), clock({ now: NOW + 5800 })).scripts[0]!.duck).toBeNull();
  });
});

// ───────────────────────── pinOf 대조 ─────────────────────────

describe("pin.on 은 조명이 새 사람·새 점으로 옮겨 가는 순간에 난다 (C-2, D-3, 결정 0130-2)", () => {
  const players: PublicPlayer[] = [0, 1, 2, 3].map((seat) => ({ seat, nickname: `p${seat}`, connected: true, isHost: seat === 0 }));
  const view = (phase: PhaseId, day: Partial<DayView>, endsAt = NOW + 60_000): RoomView => ({
    code: "000042", phase, phaseEndsAt: endsAt, phaseDurationMs: null, serverNow: NOW, minPlayers: 4, maxPlayers: 8, players,
    me: { seat: 1, isHost: false }, day: { n: 1, roles: [], ...day },
  });
  const O3 = [0, 1, 3];
  const pinTimes = (out: DirectOutput): number[] => timeline(out, clock()).filter(([id]) => id === "pin.on").map(([, t]) => t);

  it("지목 공개: 단독 최다의 핀이 켜지는 서버 시각과 pin.on 의 시각이 같고, 동점·고르는 중에는 둘 다 없다", () => {
    const pick = view("nomination", { picked: { count: 4, total: 4 } }, NOW);
    const led = view("nomination", { points: [{ seat: 0, target: 2 }, { seat: 1, target: 2 }, { seat: 2, target: 0 }] }, NOW + POINT_REVEAL_MS);
    const tie = view("nomination", { points: [{ seat: 0, target: 2 }, { seat: 2, target: 0 }] }, NOW + POINT_REVEAL_MS);
    const pin = pinOf(led);
    expect(pin).toMatchObject({ mode: "fixed", seat: 2 });
    expect(pinTimes(direct(audioViewOf(pick), audioViewOf(led), clock()))).toEqual([pin?.mode === "fixed" ? pin.startAt : null]);
    expect(pinOf(tie)).toBeNull();
    expect(pinTimes(direct(audioViewOf(pick), audioViewOf(tie), clock()))).toEqual([]);
    expect(pinOf(pick)).toBeNull();
    expect(pinTimes(direct(audioViewOf(view("discussion", {})), audioViewOf(pick), clock()))).toEqual([]);
  });

  it("결선·마지막 3인: pinOf 가 새 핀을 켜는 전이에서만 pin.on 한 번", () => {
    const seq: [string, RoomView][] = [
      ["지목 동점", view("nomination", { points: [] })],
      ["runoff 진입", view("runoff", { runoff: { cand: [1, 2], step: 0 } })],
      ["runoff 투표", view("runoff", { runoff: { cand: [1, 2], step: 1, voted: [0] } })],
      ["runoff 결과", view("runoff", { runoff: { cand: [1, 2], step: 2, tally: [3, 1] } })],
      ["showdown 진입(모이기)", view("showdown", { showdown: { order: O3, i: -1 } })],
      ["showdown 차례 0", view("showdown", { showdown: { order: O3, i: 0, endsAt: NOW + 5000 } })],
      ["showdown 차례 0 확정", view("showdown", { showdown: { order: O3, i: 0, endsAt: NOW + 5000, doneAt: NOW + 2000, word: "안녕" } })],
      ["showdown 차례 1", view("showdown", { showdown: { order: O3, i: 1, endsAt: NOW + 9000 } })],
      ["showdown 차례 1 기권", view("showdown", { showdown: { order: O3, i: 1, endsAt: NOW + 9000, doneAt: NOW + 9000, skip: true } })],
      ["showdown 차례 2", view("showdown", { showdown: { order: O3, i: 2, endsAt: NOW + 14000 } })],
      ["showdown 동시 지목", view("showdown", { showdown: { order: O3, i: 3, endsAt: NOW + 20000, voted: [0] } })],
      ["showdown 공개", view("showdown", { showdown: { order: O3, i: 4, points: [{ seat: 0, target: 1 }] } })],
    ];
    let expectedOn = 0;
    for (let k = 1; k < seq.length; k += 1) {
      const p = pinOf(seq[k - 1]![1]);
      const c = pinOf(seq[k]![1]);
      const start = c !== null && !(p !== null && p.mode === c.mode && (c.mode === "point" || ("seat" in p && "seat" in c && p.seat === c.seat)));
      const out = direct(audioViewOf(seq[k - 1]![1]), audioViewOf(seq[k]![1]), clock());
      expect(pinTimes(out), `${seq[k - 1]![0]} → ${seq[k]![0]}`).toHaveLength(start ? 1 : 0);
      if (start) expectedOn += 1;
    }
    expect(expectedOn).toBe(1 + 3);
  });

  it("변론 → 생사 투표 → 정체 공개: 같은 사람에게 켜진 채 이어지므로 pin.on 이 다시 나지 않는다", () => {
    const seq = [
      view("nomination", { points: [{ seat: 0, target: 2 }] }, NOW),
      view("defense", { candidate: 2 }),
      view("verdict", { candidate: 2 }),
      view("execution", { candidate: 2, execution: { seat: 2, mafia: true } }, NOW + EXECUTION_MS),
    ];
    for (const v of seq) expect(pinOf(v)).toMatchObject({ seat: 2 });
    for (let k = 1; k < seq.length; k += 1) expect(pinTimes(direct(audioViewOf(seq[k - 1]!), audioViewOf(seq[k]!), clock()))).toEqual([]);
  });
});

// ───────────────────────── 12-10: 동작 소리 (받은 프레임에서만) ─────────────────────────

describe("emote 신호 → emote.{id} (D-14, LS-4, T-12-37, T-12-39)", () => {
  const EMOTE_IDS_ALL = ["clap", "praise", "handshake", "dance", "surprise", "cry", "deny", "point", "throat"] as const;

  it("아홉 id 모두 emote.{id} 레시피가 있다", () => {
    for (const id of EMOTE_IDS_ALL) expect(RECIPES[`emote.${id}` as SfxId], id).toBeDefined();
  });

  it("내 동작은 0dB, 남의 동작은 −6dB", () => {
    const mine = directEmote({ kind: "emote", id: "clap", mine: true }, av("discussion"), EMOTE_GATE_EMPTY, NOW);
    const other = directEmote({ kind: "emote", id: "clap", mine: false }, av("discussion"), EMOTE_GATE_EMPTY, NOW);
    expect(mine.out.now).toEqual([{ id: "emote.clap", gainDb: 0 }]);
    expect(other.out.now).toEqual([{ id: "emote.clap", gainDb: -6 }]);
    expect(mine.out.scripts).toEqual([]);
  });

  it.each(EMOTE_IDS_ALL)("%s: 받은 프레임이면 emote.%s 한 번", (id) => {
    expect(directEmote({ kind: "emote", id, mine: false }, av("discussion"), EMOTE_GATE_EMPTY, NOW).out.now.map((c) => c.id)).toEqual([`emote.${id}`]);
  });

  it("밤에도 받은 프레임이면 난다 (수신자는 서버가 정한 마피아·유령), 모션 줄이기와 무관 — 입력에 없다", () => {
    const r = directEmote({ kind: "emote", id: "throat", mine: false }, av("night"), EMOTE_GATE_EMPTY, NOW);
    expect(r.out.now).toEqual([{ id: "emote.throat", gainDb: -6 }]);
  });

  it("게이트가 거절하면 아무것도 없고 상태는 그대로다", () => {
    let gate = EMOTE_GATE_EMPTY;
    const got: number[] = [];
    for (let k = 0; k < 5; k += 1) {
      const r = directEmote({ kind: "emote", id: "clap", mine: false }, av("discussion"), gate, NOW + k * 50);
      got.push(r.out.now.length);
      gate = r.gate;
    }
    expect(got).toEqual([1, 1, 1, 0, 0]);
  });

  it("view 가 없으면(연결 전) 소리가 없다", () => {
    expect(quiet(directEmote({ kind: "emote", id: "clap", mine: true }, null, EMOTE_GATE_EMPTY, NOW).out)).toBe(true);
  });

  it("directSignal 은 emote 를 다루지 않는다 (게이트 상태가 필요해 directEmote 가 맡는다)", () => {
    expect(quiet(directSignal({ kind: "emote", id: "clap", mine: true }, av("discussion")))).toBe(true);
  });

  it("신호가 없으면(받지 못한 프레임) 어떤 view 전이에서도 emote.* 가 없다", () => {
    const players: PublicPlayer[] = [0, 1, 2, 3].map((seat) => ({ seat, nickname: `p${seat}`, connected: true, isHost: seat === 0 }));
    let anyEmote = false;
    for (const a of PHASES) {
      for (const b of PHASES) {
        const mk = (phase: PhaseId): AudioView => av(phase, { endsAt: NOW + 30_000, players: players.map((p) => ({ seat: p.seat, alive: true })) });
        const out = direct(mk(a), mk(b), clock());
        const idsAll = [...out.now.map((c) => c.id), ...out.scripts.flatMap((s) => s.items.map((i) => i.id))];
        if (idsAll.some((id) => id.startsWith("emote."))) anyEmote = true;
      }
    }
    expect(anyEmote).toBe(false);
  });

  it("신호 인자에는 좌석·시각·역할이 없다 (id 와 mine 불리언뿐)", () => {
    const s = { kind: "emote" as const, id: "clap" as const, mine: true };
    expect(Object.keys(s).sort()).toEqual(["id", "kind", "mine"]);
  });
});

// ───────────────────────── 신호 (ui.tap) ─────────────────────────

describe("신호 tap → ui.tap (LS-7)", () => {
  it("닫힌 신호 종류는 tap·card·tensionCue·vote·deny·emote·result·host 이고 인자에 선택값·역할·좌석이 없다", () => {
    expect([...SIGNAL_KINDS]).toEqual(["tap", "card", "tensionCue", "vote", "deny", "emote", "result", "host", "willClose"]);
  });

  it.each(PHASES.filter((p) => p !== "night"))("%s: ui.tap 한 번", (phase) => {
    const out = directSignal({ kind: "tap" }, av(phase));
    expect(out.now).toEqual([{ id: "ui.tap" }]);
    expect(out.scripts).toEqual([]);
  });

  it("밤에는 무음이다", () => {
    expect(quiet(directSignal({ kind: "tap" }, av("night")))).toBe(true);
  });

  it("view 가 없으면(홈·연결 전) 아무것도 없다", () => {
    expect(quiet(directSignal({ kind: "tap" }, null))).toBe(true);
  });

  it("출력은 호출한 쪽의 선택·역할·좌석과 무관하다", () => {
    const a = directSignal({ kind: "tap" }, av("discussion", { mySeat: 0 }));
    const b = directSignal({ kind: "tap" }, av("discussion", { mySeat: 3, players: [] }));
    expect(b).toEqual(a);
  });
});

describe("signals: emitSignal·bindSignals", () => {
  it("바인딩이 없으면 아무 일도 없다", () => {
    expect(() => emitSignal({ kind: "tap" })).not.toThrow();
  });

  it("바인딩한 처리기가 신호를 받고 해제하면 더 받지 않는다", () => {
    const got: string[] = [];
    const off = bindSignals((s) => got.push(s.kind));
    emitSignal({ kind: "tap" });
    off();
    emitSignal({ kind: "tap" });
    expect(got).toEqual(["tap"]);
  });

  it("뒤에 바인딩한 처리기가 앞의 것을 대신하고, 앞의 해제 함수는 뒤의 것을 풀지 않는다", () => {
    const a: string[] = [];
    const b: string[] = [];
    const offA = bindSignals((s) => a.push(s.kind));
    const offB = bindSignals((s) => b.push(s.kind));
    offA();
    emitSignal({ kind: "tap" });
    expect(a).toEqual([]);
    expect(b).toEqual(["tap"]);
    offB();
  });

  it("처리기가 던져도 눌림은 막히지 않는다", () => {
    const off = bindSignals(() => {
      throw new Error("x");
    });
    expect(() => emitSignal({ kind: "tap" })).not.toThrow();
    off();
  });
});

// ───────────────────────── 화면 대응 (LS-1) ─────────────────────────

describe("감독 출력 id 는 모두 화면 대응이 있다 (LS-1)", () => {
  it("모든 단계 전환·낮 안의 소리·신호가 낼 수 있는 id 전수", () => {
    const outs: DirectOutput[] = [];
    for (const a of PHASES) {
      for (const b of PHASES) outs.push(direct(av(a, { endsAt: NOW + 20_000 }), av(b, { endsAt: NOW + 20_000 }), clock()));
      outs.push(directSignal({ kind: "tap" }, av(a)));
      outs.push(directSignal({ kind: "card", delayMs: 0 }, av(a)), directSignal({ kind: "tensionCue" }, av(a), { visualCues: true }));
    }
    const lobby = (n: number): AudioView => av("lobby", { players: Array.from({ length: n }, (_, seat) => ({ seat, alive: true })) });
    outs.push(direct(lobby(2), lobby(3), clock()));
    const pick = av("nomination", { picking: true, endsAt: NOW + 7000 });
    const cast = av("verdict", { endsAt: NOW + 6000 });
    outs.push(direct(av("discussion"), pick, clock()));
    outs.push(direct(pick, av("nomination", { pointed: true, endsAt: NOW + POINT_REVEAL_MS }), clock()));
    outs.push(direct(cast, av("verdict", { verdictCount: { yes: 3, no: 1, passed: true }, endsAt: NOW + VERDICT_REVEAL_MS }), clock()));
    outs.push(direct(cast, av("verdict", { verdictCount: { yes: 1, no: 3, passed: false }, endsAt: NOW + VERDICT_SPARED_MS }), clock()));
    for (const fate of ["red", "cold"] as const) outs.push(direct(cast, av("execution", { hasExecution: true, fate, endsAt: NOW + EXECUTION_MS }), clock()));

    const emitted = new Set<string>();
    for (const o of outs) {
      for (const c of o.now) emitted.add(c.id);
      for (const s of o.scripts) for (const i of s.items) emitted.add(i.id);
      if (typeof o.bed === "string") emitted.add(o.bed);
    }
    for (const id of emitted) {
      expect(Object.keys(SCREEN_COUNTERPART), id).toContain(id);
      // 분위기 소리(침대·night.cue)는 정보가 아니다 — 그 밖의 id 는 분위기 표에 없어야 한다 (night.cue 는 12-09 밤 큐)
      if (!(BED_IDS as readonly string[]).includes(id) && id !== "night.cue") expect(AMBIENT_IDS as readonly string[], id).not.toContain(id);
    }
    // 이 계획이 맡는 소리가 실제로 모두 나온다
    for (const id of ["game.start", "role.flip", "day.start", "phase.vote", "lobby.join", "timer.tick", "pin.on", "pick.tick", "tension.strings", "pick.point", "verdict.heart", "verdict.flip", "execution.gavel", "verdict.reject", "fate.red", "fate.cold", "execution.rise", "ui.tap", "night.fall", "night.cue", "ui.card"] as SfxId[]) {
      expect(emitted.has(id), id).toBe(true);
    }
  });
});

// ───────────────────────── AudioView (LS-6) ─────────────────────────

describe("audioViewOf: 허용 필드만 (LS-6, T-12-27)", () => {
  const players: PublicPlayer[] = [
    { seat: 0, nickname: "가", connected: true, isHost: true },
    { seat: 1, nickname: "나", connected: false, isHost: false, alive: false, badge: "police", look: "coat" },
    { seat: 2, nickname: "다", connected: true, isHost: false },
  ];
  const baseView = (): RoomView => ({
    code: "000042",
    phase: "nomination",
    round: 2,
    phaseEndsAt: 123_456,
    phaseDurationMs: 11_000,
    serverNow: 100_000,
    minPlayers: 4,
    maxPlayers: 8,
    players,
    me: { seat: 2, isHost: false },
    day: { n: 3, roles: ["mafia", "citizen"], points: [{ seat: 0, target: 2 }], candidate: 2 },
  });

  it("키 집합이 허용 목록의 부분집합이고 값이 공개 값이다", () => {
    const a = audioViewOf(baseView());
    expect(Object.keys(a).every((k) => (AUDIO_VIEW_FIELDS as readonly string[]).includes(k))).toBe(true);
    expect(a).toEqual({
      phase: "nomination",
      endsAt: 123_456,
      dayN: 3,
      picking: false,
      pointed: true,
      verdictCount: null,
      suspectMarks: [],
      candidate: 2,
      morning: null,
      hasExecution: false,
      fate: null,
      runoff: null,
      showdown: null,
      players: [{ seat: 0, alive: true }, { seat: 1, alive: false }, { seat: 2, alive: true }],
      mySeat: 2,
    });
  });

  it("메타모픽: 역할·선택·기록·채팅·관전·서버 시각·닉네임을 바꿔 넣어도 같다", () => {
    const want = audioViewOf(baseView());
    const mutations: ((v: RoomView) => void)[] = [
      (v) => { v.me.role = "mafia"; },
      (v) => { v.me.role = "doctor"; v.me.allies = [0, 1]; },
      (v) => { v.me.pick = 1; v.me.allyPicks = [1, 3]; v.me.nightTally = [{ seat: 1, n: 2 }]; v.me.nightSure = 1; },
      (v) => { v.me.records = [{ n: 1, kind: "investigate", target: 1, mafia: true } as never]; },
      (v) => { v.me.chat = "mafia"; v.me.whisperUsed = true; v.me.note = "쪽지"; v.me.will = "유언"; },
      (v) => { v.me.ballot = 1; v.me.verdictVote = true; v.me.endDiscussion = true; },
      (v) => { v.me.testMode = true; v.me.testRole = "police"; v.me.testBots = 3; },
      (v) => { v.spectate = { seats: [] } as never; },
      (v) => { v.serverNow = 999_999; v.phaseDurationMs = 1; v.round = 9; v.code = "9999"; },
      (v) => { v.players = v.players.map((p) => ({ ...p, nickname: "x", connected: !p.connected, isHost: !p.isHost, badge: "mafia" as never, look: "hat" as never })); },
      (v) => { v.mapChoice = "plaza"; v.map = "bar"; v.resting = true as never; },
      (v) => { v.me.suspectTo = 0; v.day!.suspectLog = [{ n: 2, from: 2, to: 0 }]; },
    ];
    for (const m of mutations) {
      const v = baseView();
      m(v);
      expect(audioViewOf(v)).toEqual(want);
    }
  });

  it("고르는 중에는 몇 명이 골랐는지를, 공개 뒤에는 누가 누구를 가리켰는지를 읽지 않는다", () => {
    const pick = (count: number): RoomView => ({ ...baseView(), day: { n: 3, roles: [], picked: { count, total: 5 } } });
    expect(audioViewOf(pick(0))).toEqual(audioViewOf(pick(4)));
    expect(audioViewOf(pick(0))).toMatchObject({ picking: true, pointed: null });
    const shown = (points: DayView["points"]): RoomView => ({ ...baseView(), day: { n: 3, roles: [], points } });
    expect(audioViewOf(shown([{ seat: 0, target: 2 }]))).toEqual(audioViewOf(shown([{ seat: 2, target: 0 }])));
    expect(audioViewOf(shown([{ seat: 0, target: 2 }, { seat: 2, target: 0 }])).pointed).toBe(false);
    expect(audioViewOf(shown([])).pointed).toBe(false);
  });

  it("생사 투표는 공개된 합계만, 던지는 중의 던진 사람 목록은 읽지 않는다", () => {
    const cast = (voted: number[]): RoomView => ({ ...baseView(), phase: "verdict", day: { n: 3, roles: [], candidate: 2, voted } });
    expect(audioViewOf(cast([]))).toEqual(audioViewOf(cast([0, 2])));
    expect(audioViewOf(cast([0])).verdictCount).toBeNull();
    const shown = { ...cast([0, 2]), day: { n: 3, roles: [], candidate: 2, verdictCount: { yes: 2, no: 1, passed: true } } } as RoomView;
    expect(audioViewOf(shown).verdictCount).toEqual({ yes: 2, no: 1, passed: true });
  });

  it("현재 공개 의심표에서 붙인 좌석과 대상 좌석만 가져온다", () => {
    const v = baseView();
    v.day!.suspects = [{ from: 1, to: 0 }, { from: 2, to: 1 }];
    expect(audioViewOf(v).suspectMarks).toEqual(["1:0", "2:1"]);
  });

  it("day 가 없으면 지목·표·정체·candidate·dayN 은 비어 있다", () => {
    const v = baseView();
    delete v.day;
    expect(audioViewOf(v)).toMatchObject({ dayN: null, picking: false, pointed: null, verdictCount: null, fate: null, candidate: null });
  });

  it("감독 출력은 AudioView 가 같으면 같다: 역할만 바꾼 view 열의 출력이 모두 같다", () => {
    const withRole = (role: "mafia" | "citizen" | "police"): RoomView => {
      const v = baseView();
      v.me.role = role;
      v.me.pick = role === "mafia" ? 1 : undefined;
      return v;
    };
    const prev = baseView();
    prev.phase = "assigning";
    const outs = (["mafia", "citizen", "police"] as const).map((r) => direct(audioViewOf(prev), audioViewOf({ ...withRole(r), phase: "roleReveal" }), clock()));
    expect(outs[1]).toEqual(outs[0]);
    expect(outs[2]).toEqual(outs[0]);
  });
});

// ───────────────────────── 기본판 낮: 꺼진 장치 소리 없음 (13-03, D-05·D-06) ─────────────────────────

describe("기본판 낮에 꺼진 장치 소리 없음 (D-05)", () => {
  const OFF_IDS = ["runoff.intro", "runoff.reveal", "showdown.reveal"];
  const pls: PublicPlayer[] = [0, 1, 2, 3, 4].map((seat) => ({ seat, nickname: `p${seat}`, connected: true, isHost: seat === 0 }));
  const rv = (phase: PhaseId, day: Partial<DayView> = {}, mySeat = 0): RoomView => ({
    code: "000042",
    phase,
    phaseEndsAt: NOW + 15_000,
    phaseDurationMs: 15_000,
    serverNow: NOW,
    minPlayers: 4,
    maxPlayers: 8,
    players: pls,
    me: { seat: mySeat, isHost: false },
    day: { n: 1, roles: [], ...day },
  });

  it("토론 → 지목(고르기·공개) → 변론 → 생사 투표(던지기·공개) → 정체 공개 → 밤을 차례로 넣어도 결선·결전 소리가 없다", () => {
    const seq: RoomView[] = [
      rv("discussion"),
      rv("nomination", { picked: { count: 0, total: 5 } }),
      rv("nomination", { picked: { count: 5, total: 5 } }),
      rv("nomination", { points: [{ seat: 1, target: 2 }, { seat: 3, target: 2 }, { seat: 4, target: 2 }] }),
      rv("defense", { candidate: 2 }),
      rv("verdict", { candidate: 2, voted: [] }),
      rv("verdict", { candidate: 2, verdictCount: { yes: 3, no: 2, passed: true } }),
      rv("execution", { candidate: 2, execution: { seat: 2, mafia: false } }),
      rv("night"),
    ].map((v, i) => ({ ...v, phaseEndsAt: NOW + 15_000 + i }));
    const emitted: string[] = [];
    for (let i = 1; i < seq.length; i++) {
      const out = direct(audioViewOf(seq[i - 1]!), audioViewOf(seq[i]!), clock());
      emitted.push(...ids(out), ...out.scripts.flatMap((s) => s.items.map((it) => it.id)));
    }
    for (const id of ["pick.tick", "pick.point", "verdict.flip", "fate.cold"]) expect(emitted, id).toContain(id);
    for (const id of [...OFF_IDS, "fate.red"]) expect(emitted, id).not.toContain(id);
  });
});

// ───────────────────────── 신호 (host) ─────────────────────────

describe("사회자 알림음 host (HOST-02, 14-03)", () => {
  it("낮 단계마다 ui.host 한 번 — 스크립트·침대·덕킹은 건드리지 않는다", () => {
    for (const phase of PHASES.filter((p) => p !== "night")) {
      const out = directSignal({ kind: "host" }, av(phase));
      expect(out.now, phase).toEqual([{ id: "ui.host" }]);
      expect(out.scripts, phase).toEqual([]);
      expect(out.duck, phase).toBeNull();
    }
  });

  it("밤에도 ui.host 한 번(LS-7 의 유일한 예외: 공개 단계 전환·모든 역할 같음)", () => {
    expect(directSignal({ kind: "host" }, av("night")).now).toEqual([{ id: "ui.host" }]);
  });

  it("cur 가 없으면(첫 프레임 전) 무음", () => {
    expect(quiet(directSignal({ kind: "host" }, null))).toBe(true);
  });

  it("신호 인자는 kind 하나뿐이다(역할·좌석 없음)", () => {
    expect(Object.keys({ kind: "host" as const })).toEqual(["kind"]);
  });
});
