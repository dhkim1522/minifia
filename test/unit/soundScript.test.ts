// 12-02: 순수 대본(script.ts) — 시각은 상수의 함수, 난수는 인자로만 (D-10, D-11, D-13, D-15, LS-11).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FLIP_FROM_AT, FLIP_LAST_AT, FLIP_RESULT_AT, flipTimes, isOneVoteGame, PICK_COUNT_BEFORE, PICK_HUSH_BEFORE, POINT_FOCUS_AT, type VerdictCount } from "../../shared/game/beats";
import { EXECUTION_MS, EXEC_HUSH_AT, EXEC_REVEAL_AT, EXEC_VANISH_AT, POINT_PICK_MS, POINT_REVEAL_MS, VERDICT_CAST_MS, VERDICT_REVEAL_MS, VERDICT_SPARED_MS } from "../../shared/game/phases";
import { ANNOUNCE_MORNING_AT, ANNOUNCE_VICTIM_AT } from "../../src/game/dayView";
import { LETTER_SEAL_AT_MS } from "../../src/game/willLetter";
import { mulberry32, recipeDurationMs } from "../../src/audio/recipes";
import {
  castScript,
  EMOTE_GATE_EMPTY,
  EMOTE_SOUND_MAX,
  EMOTE_SOUND_PER_SEC,
  EMOTE_SOUND_WINDOW_MS,
  emoteSoundGate,
  type EmoteGateState,
  flipScript,
  HUSH_DB,
  morningScript,
  nightCues,
  nightScript,
  pickScript,
  pointedScript,
  resultScript,
  tickSchedule,
  verdictScript,
  willScript,
} from "../../src/audio/script";
import { EMOTE_RENDER_MAX } from "../../src/world/emoteCap";
import { planTensionCues } from "../../src/world/tension";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ids = (s: { items: readonly { id: string }[] }): string[] => s.items.map((i) => i.id);

describe("지목 고르기 대본 — pickScript (결정 0130-2)", () => {
  it("셋·둘·하나: 마감 2.5·1.7·0.9초 전에 음이 높아지며 세 번, 현이 첫 틱과 함께 오른다", () => {
    const s = pickScript();
    const ticks = s.items.filter((i) => i.id === "pick.tick");
    expect(ticks.map((i) => -i.at)).toEqual([...PICK_COUNT_BEFORE]);
    const cents = ticks.map((i) => i.cents!);
    expect(cents[0]!).toBeLessThan(cents[1]!);
    expect(cents[1]!).toBeLessThan(cents[2]!);
    expect(s.items.filter((i) => i.id === "tension.strings").map((i) => i.at)).toEqual([-PICK_COUNT_BEFORE[0]]);
    expect(s.items).toHaveLength(4);
  });

  it("마감 직전 PICK_HUSH_BEFORE 동안 완전한 정적이고, 그 안에 우는 효과음이 없다", () => {
    const s = pickScript();
    expect(s.duck).toEqual({ fromMs: -PICK_HUSH_BEFORE, toMs: 0, db: HUSH_DB, returnMs: 900 });
    for (const i of s.items) expect(i.at + recipeDurationMs(i.id), i.id).toBeLessThanOrEqual(-PICK_HUSH_BEFORE);
  });

  it("고르기 구간 안에 든다", () => {
    for (const i of pickScript().items) expect(-i.at).toBeLessThanOrEqual(POINT_PICK_MS);
  });
});

describe("지목 공개 대본 — pointedScript (결정 0130-2)", () => {
  it("단독 최다: 0 에 한꺼번에 가리킴 → 1700 조명 → 심장 세 번", () => {
    const s = pointedScript(true);
    expect(s.items[0]).toEqual({ at: 0, id: "pick.point" });
    expect(s.items.filter((i) => i.id === "pin.on").map((i) => i.at)).toEqual([POINT_FOCUS_AT]);
    const hearts = s.items.filter((i) => i.id === "verdict.heart").map((i) => i.at);
    expect(hearts).toHaveLength(3);
    for (const at of hearts) expect(at).toBeGreaterThan(POINT_FOCUS_AT);
    for (const i of s.items) expect(i.at + recipeDurationMs(i.id), i.id).toBeLessThanOrEqual(POINT_REVEAL_MS);
  });

  it("단독 최다가 없으면(동점·무지목) 가리킴 한 번뿐이다", () => {
    expect(pointedScript(false).items).toEqual([{ at: 0, id: "pick.point" }]);
  });
});

describe("생사 투표 던지기 대본 — castScript (결정 0130-4)", () => {
  it("남은 5·4·3·2·1초 초침과 마감 직전 0.5초 정적(첫 표까지 이어진다)", () => {
    const s = castScript();
    expect(s.items).toEqual([5, 4, 3, 2, 1].map((n) => ({ at: -n * 1000, id: "timer.tick" })));
    expect(s.duck).toEqual({ fromMs: -500, toMs: FLIP_FROM_AT, db: HUSH_DB, returnMs: 600 });
    expect(5000).toBeLessThanOrEqual(VERDICT_CAST_MS);
  });
});

describe("생사 투표 공개 대본 — flipScript (결정 0130-4)", () => {
  const COUNTS: VerdictCount[] = [
    { yes: 3, no: 2, passed: true },
    { yes: 2, no: 3, passed: false },
    { yes: 5, no: 0, passed: true },
    { yes: 0, no: 4, passed: false },
    { yes: 1, no: 0, passed: true },
    { yes: 7, no: 1, passed: true },
    { yes: 2, no: 2, passed: false },
    { yes: 0, no: 0, passed: false },
  ];

  it.each(COUNTS)("찬 $yes · 반 $no · 가결 $passed: 표마다 한 음씩 화면과 같은 시각에 높아지고 결과음 하나", (count) => {
    const s = flipScript(count);
    const flips = s.items.filter((i) => i.id === "verdict.flip");
    expect(flips.map((i) => i.at)).toEqual(flipTimes(count));
    expect(flips).toHaveLength(count.yes + count.no);
    for (let i = 1; i < flips.length; i += 1) expect(flips[i]!.cents!).toBeGreaterThan(flips[i - 1]!.cents!);
    const rest = s.items.filter((i) => i.id !== "verdict.flip");
    expect(rest).toEqual([{ at: FLIP_RESULT_AT, id: count.passed ? "execution.gavel" : "verdict.reject" }]);
    const length = count.passed ? VERDICT_REVEAL_MS : VERDICT_SPARED_MS;
    for (const i of s.items) expect(i.at + recipeDurationMs(i.id), i.id).toBeLessThanOrEqual(length);
  });

  it.each(COUNTS)("찬 $yes · 반 $no: 한 표 승부일 때만 마지막 표 앞이 정적이다", (count) => {
    const s = flipScript(count);
    if (count.yes + count.no === 0 || !isOneVoteGame(count)) {
      expect(s.duck).toBeNull();
      return;
    }
    expect(s.duck).toEqual({ fromMs: FLIP_LAST_AT, toMs: FLIP_RESULT_AT, db: HUSH_DB, returnMs: 900 });
    for (const i of s.items) {
      if (i.at < FLIP_RESULT_AT) expect(i.at + recipeDurationMs(i.id), i.id).toBeLessThanOrEqual(FLIP_LAST_AT);
    }
  });
});

describe("정체 공개 대본 — verdictScript (D-13, LS-11, T-12-07, 결정 0130-5)", () => {
  const FATES = ["red", "cold"] as const;

  it("앞머리: 심장 네 번이 점점 빨라지고 정적(EXEC_HUSH_AT) 전에 시작한다", () => {
    for (const fate of FATES) {
      const hearts = verdictScript(fate).items.filter((i) => i.id === "verdict.heart").map((i) => i.at);
      expect(hearts).toEqual([500, 1350, 2100, 2750]);
      const gaps = hearts.slice(1).map((at, i) => at - hearts[i]!);
      expect(gaps).toEqual([...gaps].sort((a, b) => b - a));
      expect(hearts.at(-1)!).toBeLessThan(EXEC_HUSH_AT);
    }
  });

  it("침대는 −14dB 로 낮아졌다가 정적으로 바로 이어지고, 정체가 열리는 순간 3초에 걸쳐 돌아온다", () => {
    for (const fate of FATES) {
      const s = verdictScript(fate);
      expect(s.duck).toEqual({ fromMs: 0, toMs: EXEC_HUSH_AT, db: -14, returnMs: 0 });
      expect(s.hush).toEqual({ fromMs: EXEC_HUSH_AT, toMs: EXEC_REVEAL_AT, db: HUSH_DB, returnMs: 3000 });
    }
  });

  it("정적 구간에 시작하는 소리가 없다", () => {
    for (const fate of FATES) expect(verdictScript(fate).items.filter((i) => i.at >= EXEC_HUSH_AT && i.at < EXEC_REVEAL_AT)).toEqual([]);
  });

  it("정체음은 EXEC_REVEAL_AT 에 하나(마피아 fate.red / 아니면 fate.cold), 먼지는 EXEC_VANISH_AT", () => {
    const after = (fate: "red" | "cold") => verdictScript(fate).items.filter((i) => i.at >= EXEC_REVEAL_AT);
    expect(after("red")).toEqual([{ at: EXEC_REVEAL_AT, id: "fate.red" }, { at: EXEC_VANISH_AT, id: "execution.rise" }]);
    expect(after("cold")).toEqual([{ at: EXEC_REVEAL_AT, id: "fate.cold" }, { at: EXEC_VANISH_AT, id: "execution.rise" }]);
  });

  it("공개 전에는 정체를 알려 주는 소리가 없다: 정체음 앞 항목·덕킹·정적이 두 결과에서 똑같다", () => {
    const before = (fate: "red" | "cold") => {
      const s = verdictScript(fate);
      return { items: s.items.filter((i) => i.at < EXEC_REVEAL_AT), duck: s.duck, hush: s.hush };
    };
    expect(before("red")).toEqual(before("cold"));
    expect(before("red").items.map((i) => i.id)).not.toContain("fate.red");
  });

  it("찬반 소리(ballot.*)·카드음·부결음·의사봉이 없다(D-14) — 의사봉은 표 공개에서 이미 났다", () => {
    for (const fate of FATES) for (const id of ["ballot.yes", "ballot.no", "ui.card", "verdict.reject", "execution.gavel"]) expect(ids(verdictScript(fate))).not.toContain(id);
  });

  it("모든 소리의 시작 + 길이가 EXECUTION_MS 안이고 at 오름차순", () => {
    for (const fate of FATES) {
      const s = verdictScript(fate);
      for (const i of s.items) expect(i.at + recipeDurationMs(i.id), i.id).toBeLessThanOrEqual(EXECUTION_MS);
      const ats = s.items.map((i) => i.at);
      expect(ats).toEqual([...ats].sort((a, b) => a - b));
    }
  });

  it("같은 호출이면 같은 출력이고 매번 새 객체를 낸다(변조가 번지지 않는다)", () => {
    const makes = [() => verdictScript("red"), () => pickScript(), () => pointedScript(true), () => castScript(), () => flipScript({ yes: 3, no: 2, passed: true })];
    for (const make of makes) {
      const a = make();
      const b = make();
      expect(a).toEqual(b);
      a.items.length = 0;
      expect(make()).toEqual(b);
    }
  });
});

describe("밤 대본 — nightCues·nightScript (D-11, LS-3)", () => {
  it("elapsedMs 0 이면 50개 시드에서 planTensionCues 와 같은 목록(같은 난수열)", () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const rngA = mulberry32(seed * 7919);
      const rngB = mulberry32(seed * 7919);
      const cues = nightCues(rngA);
      expect(cues).toEqual(planTensionCues(rngB));
      expect(cues.length).toBeGreaterThanOrEqual(2);
      expect(cues.length).toBeLessThanOrEqual(4);
      expect(cues[0]!).toBeGreaterThanOrEqual(5000);
      for (let i = 1; i < cues.length; i += 1) {
        const gap = cues[i]! - cues[i - 1]!;
        expect(gap).toBeGreaterThanOrEqual(4000);
        expect(gap).toBeLessThanOrEqual(9000);
      }
      expect(cues[cues.length - 1]!).toBeLessThan(28000);
      // 난수를 쓴 횟수도 같다
      expect(rngA()).toBe(rngB());
    }
  });

  it("중간 합류(elapsedMs > 0): 큐는 모두 elapsedMs + 1000 보다 뒤이고 28000 안, 개수 0~4", () => {
    for (const elapsed of [1000, 8000, 15000, 24000, 27500]) {
      for (let seed = 1; seed <= 30; seed += 1) {
        const cues = nightCues(mulberry32(seed), elapsed);
        expect(cues.length).toBeLessThanOrEqual(4);
        for (const c of cues) {
          expect(c).toBeGreaterThan(elapsed + 1000);
          expect(c).toBeLessThan(28000);
        }
      }
    }
  });

  it("nightScript: 처음부터면 night.fall 0 + night.cue 목록, 중간 합류면 큐만", () => {
    const s = nightScript(mulberry32(9));
    expect(s.items[0]).toEqual({ at: 0, id: "night.fall" });
    expect(s.items.slice(1).every((i) => i.id === "night.cue")).toBe(true);
    expect(s.items.slice(1).map((i) => i.at)).toEqual(nightCues(mulberry32(9)));
    const mid = nightScript(mulberry32(9), 10000);
    expect(ids(mid)).not.toContain("night.fall");
  });
});

describe("결과 대본 — resultScript (D-15)", () => {
  it("n=4, 내 팀 승: role.flip 4번(+20 cents 씩), 4600 에 result.win + 박수 3 + 침대 −6dB 1400ms", () => {
    const s = resultScript({ n: 4, win: true });
    const flips = s.items.filter((i) => i.id === "role.flip");
    expect(flips.map((i) => [i.at, i.cents])).toEqual([
      [1200, 0],
      [1600, 20],
      [2000, 40],
      [2400, 60],
    ]);
    const at4600 = s.items.filter((i) => i.at >= 4600);
    expect(at4600.map((i) => [i.at, i.id, i.gainDb])).toEqual([
      [4600, "result.win", undefined],
      [4600, "emote.clap", -10],
      [4680, "emote.clap", -10],
      [4760, "emote.clap", -10],
    ]);
    expect(s.items).toHaveLength(8);
    expect(s.duck).toEqual({ fromMs: 4600, toMs: 6000, db: -6, returnMs: 250 });
  });

  it("n=8 졌을 때: role.flip 8번, 마지막 4000, result.lose", () => {
    const s = resultScript({ n: 8, win: false });
    const flips = s.items.filter((i) => i.id === "role.flip");
    expect(flips).toHaveLength(8);
    expect(flips[7]).toEqual({ at: 4000, id: "role.flip", cents: 140 });
    expect(ids(s)).toContain("result.lose");
    expect(ids(s)).not.toContain("result.win");
    expect(s.items).toHaveLength(12);
  });

  it("n 이 8 보다 크면 8번까지만, 0 이하면 뒤집기 없음", () => {
    expect(resultScript({ n: 12, win: true }).items.filter((i) => i.id === "role.flip")).toHaveLength(8);
    expect(resultScript({ n: 0, win: true }).items.filter((i) => i.id === "role.flip")).toHaveLength(0);
  });
});

describe("유언 편지 대본 — willScript (D-10)", () => {
  it("화면과 같은 시각에 인장 소리 한 번", () => {
    expect(willScript().items).toEqual([
      { at: LETTER_SEAL_AT_MS, id: "will.seal" },
    ]);
  });
});

describe("카운트다운 시각표 — tickSchedule", () => {
  it("남은 5·4·3·2·1초 경계까지 남은 ms 만(이미 지난 경계는 뺀다)", () => {
    expect(tickSchedule(7300)).toEqual([2300, 3300, 4300, 5300, 6300]);
    expect(tickSchedule(5000)).toEqual([0, 1000, 2000, 3000, 4000]);
    expect(tickSchedule(3500)).toEqual([500, 1500, 2500]);
    expect(tickSchedule(4999)).toEqual([999, 1999, 2999, 3999]);
    expect(tickSchedule(900)).toEqual([]);
    expect(tickSchedule(0)).toEqual([]);
  });
});

describe("대본 입력 경계 (LS-11)", () => {
  const src = readFileSync(`${ROOT}src/audio/script.ts`, "utf8");
  const FORBIDDEN_PARAMS = ["phaseEndsAt", "serverNow", "arrivedAt", "frame", "view", "RoomView", "role", "now"];
  const FUNCTIONS = ["verdictScript", "nightCues", "nightScript", "resultScript", "flipCue", "lightCues", "willScript", "tickSchedule", "pickScript", "pointedScript", "castScript", "flipScript"];

  it.each(FUNCTIONS)("%s 의 인자에 서버 프레임·도착 시각·역할이 없다", (name) => {
    const m = new RegExp(`export function ${name}\\(([^)]*)\\)`).exec(src);
    expect(m).not.toBeNull();
    for (const bad of FORBIDDEN_PARAMS) expect(m![1]).not.toMatch(new RegExp(`\\b${bad}\\b`));
  });

  it("입력 인터페이스의 필드 이름 목록", () => {
    const fields = (iface: string): string[] => {
      const m = new RegExp(`export interface ${iface} \\{([^}]*)\\}`).exec(src);
      expect(m).not.toBeNull();
      return [...m![1]!.matchAll(/^\s*(\w+)\??:/gm)].map((x) => x[1]!);
    };
    expect(src).not.toContain("VerdictInput"); // 판결 대본의 입력은 공개된 정체(red/cold) 하나다
    expect(fields("ResultInput")).toEqual(["n", "win"]);
    expect(src).not.toContain("AwardInput"); // 시상 입력은 없다(D-19)
    expect(fields("LightInput")).toEqual(["win"]);
    expect(src).not.toContain("WillInput");
  });

  it("전역 난수·시계·타이머를 쓰지 않는다", () => {
    const code = src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const bad of ["Math.random", "Date.now", "new Date", "performance.now", "setTimeout", "setInterval", "crypto."]) {
      expect(code).not.toContain(bad);
    }
  });

  it("11페이즈 시간표 복사 상수는 RESULT_AT 한 객체에 모여 있다", () => {
    expect(src).toContain("export const RESULT_AT");
  });
});

describe("아침 대본 — morningScript (12-06, C-5, LS-8)", () => {
  const at = (s: { items: readonly { at: number; id: string }[] }, id: string): number | undefined => s.items.find((i) => i.id === id)?.at;

  it("희생자·내가 피해자: 0 morning.dawn · 0 morning.blow · 50 kill.slash · 700 chalk.draw, 침대 bed.dawn", () => {
    const s = morningScript({ outcome: "victim", mine: true });
    expect(s.items.map((i) => [i.at, i.id])).toEqual([
      [0, "morning.dawn"],
      [0, "morning.blow"],
      [50, "kill.slash"],
      [ANNOUNCE_VICTIM_AT, "chalk.draw"],
    ]);
    expect(s.bed).toBe("bed.dawn");
    expect(s.duck).toBeNull();
  });

  it("희생자·남의 화면: kill.slash 가 없다", () => {
    const s = morningScript({ outcome: "victim", mine: false });
    expect(ids(s)).toEqual(["morning.dawn", "morning.blow", "chalk.draw"]);
  });

  it("평화: 400 morning.calm, 구출: 400 morning.saved (chalk.draw 없음)", () => {
    const calm = morningScript({ outcome: "calm", mine: false });
    const saved = morningScript({ outcome: "saved", mine: false });
    expect(ids(calm)).toEqual(["morning.dawn", "morning.calm"]);
    expect(at(calm, "morning.calm")).toBe(ANNOUNCE_MORNING_AT);
    expect(ids(saved)).toEqual(["morning.dawn", "morning.saved"]);
    expect(at(saved, "morning.saved")).toBe(ANNOUNCE_MORNING_AT);
  });

  it("mine 이 거짓이면 어떤 결과에도 kill.slash 가 없다 (LS-8 의 순수 부분)", () => {
    for (const outcome of ["calm", "saved", "victim"] as const) {
      expect(ids(morningScript({ outcome, mine: false }))).not.toContain("kill.slash");
    }
    // 희생자가 아니면 mine 이 참이어도 slash 는 없다(칼날은 선 본인의 죽음에만)
    expect(ids(morningScript({ outcome: "calm", mine: true }))).not.toContain("kill.slash");
    expect(ids(morningScript({ outcome: "saved", mine: true }))).not.toContain("kill.slash");
  });

  it("시각순으로 정렬돼 있고 같은 입력이면 같은 출력", () => {
    for (const outcome of ["calm", "saved", "victim"] as const) {
      const a = morningScript({ outcome, mine: true });
      expect(a.items.map((i) => i.at)).toEqual([...a.items.map((i) => i.at)].sort((x, y) => x - y));
      expect(morningScript({ outcome, mine: true })).toEqual(a);
    }
  });
});

// ───────────────────────── 12-10: 동작 소리 게이트 (D-14, T-12-39) ─────────────────────────

describe("emoteSoundGate: 초당 3개·동시 4개 (순수, 시각은 인자)", () => {
  /** 순서대로 시도하고 수락 여부 열을 돌려준다. 거절은 상태를 바꾸지 않는다 */
  function run(times: number[], durationMs: number): { oks: boolean[]; state: EmoteGateState } {
    let state: EmoteGateState = EMOTE_GATE_EMPTY;
    const oks: boolean[] = [];
    for (const t of times) {
      const r = emoteSoundGate(state, t, durationMs);
      oks.push(r.ok);
      state = r.next;
    }
    return { oks, state };
  }

  it("상수: 초당 3·창 1000ms·동시 4 이고 동시 상한은 EMOTE_RENDER_MAX 와 같다", () => {
    expect(EMOTE_SOUND_PER_SEC).toBe(3);
    expect(EMOTE_SOUND_WINDOW_MS).toBe(1000);
    expect(EMOTE_SOUND_MAX).toBe(4);
    expect(EMOTE_SOUND_MAX).toBe(EMOTE_RENDER_MAX);
  });

  it("1초 안에 셋까지 수락하고 넷째는 조용히 거절한다", () => {
    expect(run([0, 100, 200, 300], 200).oks).toEqual([true, true, true, false]);
  });

  it("거절은 상태를 바꾸지 않는다 (같은 객체)", () => {
    const { state } = run([0, 100, 200], 200);
    const r = emoteSoundGate(state, 300, 200);
    expect(r.ok).toBe(false);
    expect(r.next).toBe(state);
  });

  it("첫 수락 +1000ms 가 지나면 다시 수락한다 (999 는 거절, 1000 은 수락)", () => {
    expect(run([0, 100, 200, 999], 200).oks).toEqual([true, true, true, false]);
    expect(run([0, 100, 200, 1000], 200).oks).toEqual([true, true, true, true]);
  });

  it("길게 도는 소리는 동시 4개 이상을 거절한다 (초당 3 안이어도)", () => {
    // 3000ms 소리: 0·400·800 수락(초당 3) → 1100(창 안 400·800 + ...)은 수락 → 활성 4 → 1500 거절
    const r = run([0, 400, 800, 1100, 1500, 2100], 3000);
    expect(r.oks).toEqual([true, true, true, true, false, false]);
  });

  it("활성 추정이 끝나면(수락 + 길이) 다시 수락한다", () => {
    const r = run([0, 400, 800, 1100, 3050], 3000);
    expect(r.oks).toEqual([true, true, true, true, true]);
  });

  it("상태는 지난 항목을 정리한다 (무한히 자라지 않음)", () => {
    const times = Array.from({ length: 200 }, (_, i) => i * 1500);
    expect(run(times, 300).state.accepted.length).toBeLessThanOrEqual(EMOTE_SOUND_MAX);
    expect(run(times, 300).oks.every(Boolean)).toBe(true);
  });
});
