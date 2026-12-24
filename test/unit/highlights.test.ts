import { describe, expect, it } from "vitest";
import type { GameResult, SummaryRow } from "../../shared/protocol";
import { HIGHLIGHT_MAX, highlightsOf } from "../../src/game/highlights";

// 사건의 전말에서 고르는 장면(결정 0132). 좌석 0 마피아 · 1 의사 · 2 경찰 · 3~5 시민
const SEATS: GameResult["seats"] = (["mafia", "doctor", "police", "citizen", "citizen", "citizen"] as const).map((job, seat) => ({ seat, job }));
const result = (summary: SummaryRow[], winner: GameResult["winner"] = "citizenWin"): GameResult => ({ winner, seats: SEATS, summary });
const vote = (yes: number[], no: number[], candidate: number): NonNullable<SummaryRow["exec"]> => ({
  yes: yes.length, no: no.length, passed: yes.length > no.length, candidate,
  votes: [...yes.map((seat) => ({ seat, agree: true })), ...no.map((seat) => ({ seat, agree: false }))],
});
const living = () => true;
const kinds = (r: GameResult) => highlightsOf(r, living).map((h) => `${h.n}:${h.kind}`);
const CAUGHT = vote([1, 2, 3], [], 0);

describe("highlightsOf", () => {
  it("마지막은 항상 승부가 난 순간이다", () => {
    expect(kinds(result([{ n: 1, exec: CAUGHT }]))).toEqual(["1:caught"]);
    expect(kinds(result([{ n: 1, exec: vote([0, 1], [2], 3) }], "mafiaWin"))).toEqual(["1:missed"]);
    expect(kinds(result([{ n: 1, night: { target: 4, died: true } }], "mafiaWin"))).toEqual(["1:lastNight"]);
  });

  it("기록이 없거나 누가 나가서 끝난 판도 비지 않는다", () => {
    expect(kinds(result([]))).toEqual(["1:gone"]);
    expect(highlightsOf(result([], "mafiaWin"), living)[0]).toMatchObject({ kind: "gone", focus: 0 });
  });

  it("앞의 둘은 우선순위로 고르고 일어난 순서로 보여 준다. 모두 합쳐 셋을 넘지 않는다", () => {
    const rows: SummaryRow[] = [
      { n: 1, night: { target: 3, died: false, guards: [{ seat: 1, target: 3 }] } },
      { n: 2, night: { target: 3, died: true, checks: [{ seat: 2, target: 0, isMafia: true }] } },
      { n: 3, exec: vote([4], [1, 5], 0) },
      { n: 4, exec: CAUGHT },
    ];
    expect(kinds(result(rows))).toEqual(["1:saved", "3:spared", "4:caught"]);
    expect(highlightsOf(result(rows), living)).toHaveLength(HIGHLIGHT_MAX);
  });

  it("마피아의 표가 없었으면 살았을 때만 '마피아의 표로 쫓겨났다'고 한다", () => {
    expect(kinds(result([{ n: 1, exec: vote([0, 2], [1], 3) }, { n: 2, exec: CAUGHT }]))).toEqual(["1:framed", "2:caught"]);
    expect(kinds(result([{ n: 1, exec: vote([0, 1, 2, 4], [5], 3) }, { n: 2, exec: CAUGHT }]))).toEqual(["2:caught"]);
  });

  it("다른 장면이 없는 라운드는 손가락이 가장 많이 몰린 지목이다", () => {
    const crowd = highlightsOf(result([{ n: 1, points: [{ seat: 1, target: 4 }, { seat: 2, target: 4 }, { seat: 3, target: 5 }] }, { n: 2, exec: CAUGHT }]), living)[0];
    expect(crowd).toMatchObject({ kind: "crowd", title: "손가락 2개가 모였다", focus: 4, faces: [1, 2] });
  });
});
