// 12-10 → 22-12: 판결 순간 소리 — 처형 진입 대본·도착 지연 유예·재접속 (D-13, LS-10, LS-11, T-12-36, T-12-40).
// 시각 기준: T0 = endsAt − EXECUTION_MS (서버 시각). 항목의 절대 시각 = local.now + local.offset + 예약 지연.
// 대본은 공개된 정체(fate)로 시작하고(결정 0130-5) 정체음은 EXEC_REVEAL_AT 전에는 없다. 부결·동점·0표는 처형 단계가 없어 대본이 없다.
import { describe, expect, it } from "vitest";
import { EXEC_HUSH_AT, EXEC_REVEAL_AT, EXEC_VANISH_AT, EXECUTION_MS } from "../../shared/game/phases";
import type { PhaseId, PublicPlayer, RoomView } from "../../shared/protocol";
import { AUDIO_VIEW_FIELDS, audioViewOf, type AudioView } from "../../src/audio/audioView";
import { direct, directSignal, GRACE_MS, type DirectOutput, type LocalClock } from "../../src/audio/director";
import { recipeDurationMs } from "../../src/audio/recipes";
import { verdictScript } from "../../src/audio/script";
import { SCREEN_COUNTERPART } from "../../src/audio/recipes";

const T0 = 5_000_000;
const FATES = ["red", "cold"] as const;
type Fate = (typeof FATES)[number];

function av(phase: PhaseId, over: Partial<AudioView> = {}): AudioView {
  return {
    phase,
    endsAt: null,
    dayN: 1,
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

function clock(over: Partial<LocalClock> = {}): LocalClock {
  return { now: T0, offset: 0, reset: false, lastJoinAt: null, ...over };
}

interface ExecOpts {
  candidate?: number | null;
  fate?: Fate;
}
function exec(o: ExecOpts = {}): AudioView {
  const { candidate = 2, fate = "red" } = o;
  return av("execution", { endsAt: T0 + EXECUTION_MS, hasExecution: true, candidate, fate });
}
const verdictPhase = (): AudioView => av("verdict", { endsAt: T0, candidate: 2 });

interface Slot {
  /** T0 기준 ms (서버 시각) */
  at: number;
  id: string;
  gainDb?: number;
  cents?: number;
}

/** 출력의 모든 소리 줄을 T0 기준 절대 시각으로 편다. 지금 내는 줄은 도착 시각(local.now)이다 */
function slots(out: DirectOutput, local: LocalClock): Slot[] {
  const serverNow = local.now + local.offset;
  const list: Slot[] = [];
  for (const c of out.now) list.push({ at: serverNow - T0, id: c.id, ...(c.gainDb !== undefined ? { gainDb: c.gainDb } : {}), ...(c.cents !== undefined ? { cents: c.cents } : {}) });
  for (const s of out.scripts) for (const i of s.items) list.push({ at: serverNow + i.at - T0, id: i.id, ...(i.gainDb !== undefined ? { gainDb: i.gainDb } : {}), ...(i.cents !== undefined ? { cents: i.cents } : {}) });
  return list.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}
const key = (s: Slot): string => `${s.at}:${s.id}`;

function enter(o: ExecOpts, delay = 0): { out: DirectOutput; local: LocalClock } {
  const local = clock({ now: T0 + delay });
  return { out: direct(verdictPhase(), exec(o), local), local };
}

describe("처형 진입 정체 공개 대본 (D-13, P22-13, 결정 0130-5)", () => {
  it.each(FATES)("%s: 심장 넷 → 4000 정체음 → 9200 먼지. pin.on·의사봉·ballot.*·ui.card 없음", (fate) => {
    const { out, local } = enter({ fate });
    expect(slots(out, local).map(key)).toEqual([
      "500:verdict.heart",
      "1350:verdict.heart",
      "2100:verdict.heart",
      "2750:verdict.heart",
      `${EXEC_REVEAL_AT}:fate.${fate}`,
      `${EXEC_VANISH_AT}:execution.rise`,
    ]);
  });

  it("공개 전에는 정체를 알려 주는 소리가 없다: 4000 앞의 소리·덕킹·정적이 두 결과에서 같다", () => {
    const before = (fate: Fate) => {
      const { out, local } = enter({ fate });
      const run = out.scripts[0]!;
      return { slots: slots(out, local).filter((x) => x.at < EXEC_REVEAL_AT), duck: run.duck, hush: run.hush, now: out.now, bed: out.bed };
    };
    expect(before("cold")).toEqual(before("red"));
  });

  it("침대: 심장 동안 −14dB, 이어서 정체 공개까지 완전한 정적 (한 대본에 실린다)", () => {
    const { out } = enter({});
    const run = out.scripts.find((s) => s.key === "phase:execution:1");
    expect(run?.duck).toEqual({ fromMs: 0, toMs: EXEC_HUSH_AT, db: -14, returnMs: 0 });
    expect(run?.hush).toEqual({ fromMs: EXEC_HUSH_AT, toMs: EXEC_REVEAL_AT, db: -60, returnMs: 3000 });
    expect(out.bed).toBeUndefined(); // 침대는 bed.vote 로 이미 같다
  });

  it("변론자(candidate)가 없어도 공개된 정체가 있으면 대본이 선다", () => {
    const { out, local } = enter({ candidate: null });
    expect(slots(out, local).map((x) => x.id)).toContain("fate.red");
  });

  it("대본 본체는 verdictScript 와 같다 (이 규칙이 따로 시각을 만들지 않는다)", () => {
    for (const fate of FATES) {
      const { out, local } = enter({ fate });
      expect(slots(out, local).map(key).sort()).toEqual(verdictScript(fate).items.map((i) => key({ at: i.at, id: i.id })).sort());
    }
  });

  it("마지막 소리의 시각 + 길이가 EXECUTION_MS 안이다", () => {
    for (const fate of FATES) {
      const { out, local } = enter({ fate });
      for (const s of slots(out, local)) expect(s.at + recipeDurationMs(s.id as never), s.id).toBeLessThanOrEqual(EXECUTION_MS);
    }
  });
});

describe("도착 지연 유예 (LS-11, T-12-40)", () => {
  it("유예 상수는 250ms 한 곳이다", () => {
    expect(GRACE_MS).toBe(250);
  });

  it.each([0, 100, 600, 800, 3500])("도착 지연 %dms: 예약 지점은 서버 시각 T0 + at 이고 유예보다 지난 항목은 버려진다", (delay) => {
    const { out, local } = enter({}, delay);
    const kept = verdictScript("red").items.filter((i) => i.at - delay >= -GRACE_MS);
    // 지금 내는 항목(이미 지났지만 유예 안)은 도착 시각(= delay)에, 앞의 항목은 T0 + at 에 선다
    const expected = kept.map((i) => key({ at: Math.max(i.at, delay), id: i.id }));
    expect(slots(out, local).map(key).sort()).toEqual(expected.sort());
  });

  it("경계: 500 의 심장은 750 도착까지 지금 나고 751 도착이면 버려진다", () => {
    expect(enter({}, 750).out.now.map((c) => c.id)).toEqual(["verdict.heart"]);
    expect(enter({}, 751).out.now).toEqual([]);
  });

  it("도착이 늦으면 덕킹·정적도 남은 구간만", () => {
    const run = (d: number) => enter({}, d).out.scripts.find((s) => s.key === "phase:execution:1")!;
    for (const d of [0, 100, 800]) {
      expect(run(d).duck).toMatchObject({ fromMs: 0, toMs: EXEC_HUSH_AT - d });
      expect(run(d).hush).toMatchObject({ fromMs: EXEC_HUSH_AT - d, toMs: EXEC_REVEAL_AT - d });
    }
    expect(run(3500).duck).toBeNull();
    expect(run(3500).hush).toMatchObject({ fromMs: 0, toMs: 500 });
    expect(run(EXEC_REVEAL_AT).hush).toBeUndefined();
  });

  it("오프셋이 있어도 서버 시각 기준이다 (local.now + offset)", () => {
    const local = clock({ now: T0 - 40_000 + 300, offset: 40_000 });
    const out = direct(verdictPhase(), exec({}), local);
    const base = enter({}, 300);
    expect(slots(out, local).map(key)).toEqual(slots(base.out, base.local).map(key));
  });

  it("공개 전에 도착하기만 하면 어떤 지연에서도 정체음은 화면과 같은 4000 이다", () => {
    for (const d of [0, 100, 300, 800, 1500, 2750, 3999]) {
      const { out, local } = enter({}, d);
      expect(slots(out, local).some((x) => x.id === "fate.red" && x.at === EXEC_REVEAL_AT), `delay ${d}`).toBe(true);
    }
  });
});

describe("재접속·되풀이·정리 (LS-10)", () => {
  it("처형 중간에 처음 받은 view 는 침대뿐 (대본·소리 없음)", () => {
    const out = direct(null, exec({}), clock({ now: T0 + 1500 }));
    expect(out.bed).toBe("bed.vote");
    expect(out.scripts).toEqual([]);
    expect(out.now).toEqual([]);
  });

  it("연결 번호가 바뀐 렌더는 처형 대본이 없다", () => {
    const out = direct(verdictPhase(), exec({}), clock({ reset: true }));
    expect(out.scripts).toEqual([]);
    expect(out.now).toEqual([]);
    expect(out.bed).toBe("bed.vote");
  });

  it("같은 처형 view 의 되풀이는 새 예약이 없다", () => {
    const out = direct(exec({}), exec({}), clock({ now: T0 + 500 }));
    expect(out.scripts).toEqual([]);
    expect(out.now).toEqual([]);
    expect(out.cancel).toEqual([]);
  });

  it("처형이 끝나 밤으로 가면 남은 처형 대본 키를 취소한다", () => {
    const out = direct(exec({}), av("night", { endsAt: T0 + 40_000 }), clock({ now: T0 + 3000 }));
    expect(out.cancel).toContain("phase:execution:1");
  });

  it("정체가 없는 처형 view(이상한 값)는 대본이 없다", () => {
    const out = direct(verdictPhase(), av("execution", { endsAt: T0 + EXECUTION_MS, candidate: 2 }), clock());
    expect(out.scripts).toEqual([]);
    expect(out.now).toEqual([]);
  });

  it("마감이 없는 처형 view 는 대본이 없다", () => {
    const out = direct(verdictPhase(), av("execution", { endsAt: null, hasExecution: true, fate: "red", candidate: 2 }), clock());
    expect(out.scripts).toEqual([]);
    expect(slots(out, clock()).length).toBe(0);
  });

  it("부결(처형 단계 없음): 찬반 → 밤 전환에는 처형 대본·pin.on 이 없다", () => {
    const out = direct(verdictPhase(), av("night", { endsAt: T0 + 40_000 }), clock());
    expect(out.scripts.every((s) => !s.key.startsWith("phase:execution"))).toBe(true);
    expect(out.now.map((c) => c.id)).not.toContain("pin.on");
  });
});

describe("audioViewOf: 처형은 존재와 공개된 정체뿐 (LS-6, 결정 0130-5)", () => {
  const players: PublicPlayer[] = [0, 1, 2, 3].map((seat) => ({ seat, nickname: `p${seat}`, connected: true, isHost: seat === 0 }));
  const view = (day: RoomView["day"]): RoomView => ({
    code: "000042", phase: "execution", phaseEndsAt: T0 + EXECUTION_MS, phaseDurationMs: null, serverNow: T0, minPlayers: 4, maxPlayers: 8, players, me: { seat: 1, isHost: false }, day,
  });

  it("day.execution 이 있으면 hasExecution 참과 정체 — 처형자 좌석은 읽지 않는다", () => {
    const a = audioViewOf(view({ n: 1, roles: [], candidate: 2, execution: { seat: 2, mafia: true } }));
    expect(a).toMatchObject({ hasExecution: true, fate: "red" });
    expect(audioViewOf(view({ n: 1, roles: [], candidate: 2, execution: { seat: 3, mafia: true } }))).toEqual(a);
    expect(audioViewOf(view({ n: 1, roles: [], candidate: 2, execution: { seat: 2, mafia: false } })).fate).toBe("cold");
    expect(Object.keys(a).every((k) => (AUDIO_VIEW_FIELDS as readonly string[]).includes(k))).toBe(true);
    expect("verdict" in a).toBe(false);
    expect("hasBallots" in a).toBe(false);
  });

  it("처형자가 없으면 거짓", () => {
    expect(audioViewOf(view({ n: 1, roles: [] })).hasExecution).toBe(false);
    expect(audioViewOf(view({ n: 1, roles: [], candidate: 2 }))).toMatchObject({ hasExecution: false, fate: null });
  });
});

// ───────────────────────── 결선·마지막 3인·핀 (D-3) ─────────────────────────

const ids = (out: DirectOutput): string[] => out.now.map((c) => c.id);
const quiet = (out: DirectOutput): boolean => out.cancel.length === 0 && !("bed" in out) && out.scripts.length === 0 && out.now.length === 0 && out.duck === null;
const runoff = (step: 0 | 1 | 2): AudioView => av("runoff", { endsAt: T0 + 20_000, runoff: { step } });
const showdown = (i: number, over: Partial<AudioView> = {}): AudioView => av("showdown", { endsAt: T0 + 30_000, showdown: { order: [0, 1, 3], i }, ...over });

describe("결선 (runoff.intro · pin.on · runoff.reveal)", () => {
  it("runoff 진입: runoff.intro 와 pin.on 이 한 번씩 (침대는 bed.vote 그대로)", () => {
    const out = direct(av("nomination", { endsAt: T0 }), runoff(0), clock());
    expect(ids(out).sort()).toEqual(["pin.on", "runoff.intro"]);
    expect("bed" in out).toBe(false);
  });

  it("step 이 2 로 바뀌는 순간 runoff.reveal 한 번", () => {
    expect(ids(direct(runoff(1), runoff(2), clock()))).toEqual(["runoff.reveal"]);
    expect(ids(direct(runoff(0), runoff(2), clock()))).toEqual(["runoff.reveal"]);
  });

  it("step 0 → 1·같은 step 되풀이(2 → 2)는 소리가 없다", () => {
    expect(quiet(direct(runoff(0), runoff(1), clock()))).toBe(true);
    expect(quiet(direct(runoff(2), runoff(2), clock()))).toBe(true);
  });

  it("첫 스냅샷·epoch 변경은 침대만 (step 2 여도 reveal 없음)", () => {
    const first = direct(null, runoff(2), clock());
    expect(first.now).toEqual([]);
    expect(first.bed).toBe("bed.vote");
    expect(direct(runoff(1), runoff(2), clock({ reset: true })).now).toEqual([]);
  });
});

describe("마지막 3인 (pin.on · showdown.reveal)", () => {
  it("모이기(i −1)에는 소리가 없고, 0~2 차례 시작마다 pin.on 한 번", () => {
    expect(direct(av("nomination", { endsAt: T0 }), showdown(-1), clock()).now).toEqual([]);
    expect(ids(direct(showdown(-1), showdown(0), clock()))).toEqual(["pin.on"]);
    expect(ids(direct(showdown(0), showdown(1), clock()))).toEqual(["pin.on"]);
    expect(ids(direct(showdown(1), showdown(2), clock()))).toEqual(["pin.on"]);
  });

  it("같은 차례 안(확정·한마디 갱신)은 말하는 사람이 같아 소리가 없다", () => {
    const done = showdown(0, { showdown: { order: [0, 1, 3], i: 0 } });
    expect(quiet(direct(showdown(0), done, clock()))).toBe(true);
  });

  it("동시 지목(i 3)에는 핀 소리가 없고, 공개(i 4)가 되는 순간 showdown.reveal 한 번", () => {
    expect(direct(showdown(2), showdown(3), clock()).now).toEqual([]);
    expect(ids(direct(showdown(3), showdown(4), clock()))).toEqual(["showdown.reveal"]);
    expect(quiet(direct(showdown(4), showdown(4), clock()))).toBe(true);
  });

  it("첫 스냅샷은 침대만이다", () => {
    expect(direct(null, showdown(1), clock()).now).toEqual([]);
  });
});

describe("신호 vote·deny (LS-7)", () => {
  it.each(["lobby", "discussion", "nomination", "runoff", "showdown", "defense", "verdict", "execution", "morning", "ended"] as const)("%s: vote → vote.cast, deny → ui.deny 한 번", (phase) => {
    expect(directSignal({ kind: "vote" }, av(phase)).now).toEqual([{ id: "vote.cast" }]);
    expect(directSignal({ kind: "deny" }, av(phase)).now).toEqual([{ id: "ui.deny" }]);
  });

  it("밤에는 둘 다 무음", () => {
    expect(quiet(directSignal({ kind: "vote" }, av("night")))).toBe(true);
    expect(quiet(directSignal({ kind: "deny" }, av("night")))).toBe(true);
  });

  it("신호에는 값이 없다 — 객체 키가 kind 하나뿐이다", () => {
    const yes = { kind: "vote" as const };
    const no = { kind: "vote" as const };
    expect(JSON.stringify(directSignal(yes, av("verdict")))).toBe(JSON.stringify(directSignal(no, av("verdict", { mySeat: 3 }))));
    expect(Object.keys(yes)).toEqual(["kind"]);
  });

  it("이 계획이 새로 내는 id 는 모두 화면 대응 표에 있다", () => {
    for (const id of ["runoff.intro", "runoff.reveal", "showdown.reveal", "vote.cast", "ui.deny", "pin.on"] as const) expect(SCREEN_COUNTERPART[id], id).toBeTruthy();
  });
});
