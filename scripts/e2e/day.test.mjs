// scripts/e2e/day.mjs 의 순수 판정 단위 시험(결정 0130): 공개 전 비밀(VS)·최후 변론(DF)·유언 시트 기하(WF-G).
import assert from "node:assert/strict";
import test from "node:test";
import { SECRET_DAY_KEYS, defenseChatChecks, secretChecks, willSheetChecks } from "./day.mjs";

const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const ids = (lines) => Object.fromEntries(lines.map((l) => [l.id, l.ok]));
const page = (over = {}) => ({ who: "방장", dayKeys: ["n", "picked"], dots: "3/4", flips: 0, votes: null, ...over });

test("secretChecks: 모든 페이지가 같은 점만 보고 자료에 비밀 값이 없으면 VS1~VS3 통과", () => {
  const lines = secretChecks([page(), page({ who: "참가자" })], "3/4");
  assert.deepEqual(ids(lines), { VS1: true, VS2: true, VS3: true });
  for (const l of lines) assert.deepEqual(Object.keys(l).sort(), ["detail", "id", "label", "ok"]);
});

test("VS1: 지목 선·찬반 집계·정체 값 중 하나라도 자료에 있으면 실패한다", () => {
  for (const key of SECRET_DAY_KEYS) assert.deepEqual(ids(secretChecks([page(), page({ dayKeys: ["n", key] })], "3/4")), { VS1: false, VS2: true, VS3: true }, key);
});

test("VS2·VS3: 점이 다르거나 뒤집힌 표·득표 글이 먼저 보이면 실패한다", () => {
  assert.equal(ids(secretChecks([page(), page({ dots: "2/4" })], "3/4")).VS2, false);
  assert.equal(ids(secretChecks([page({ dots: null })], "3/4")).VS2, false);
  assert.equal(ids(secretChecks([page({ flips: 1 })], "3/4")).VS3, false);
  assert.equal(ids(secretChecks([page({ votes: 2 })], "3/4")).VS3, false);
});

test("secretChecks·defenseChatChecks: 측정값이 없으면 통과시키지 않는다", () => {
  for (const lines of [secretChecks([], "3/4"), secretChecks([page()], null), defenseChatChecks([], { accusedSeat: 1 }), defenseChatChecks([{ who: "방장", accused: true, canType: true, sheets: 0, pinSeat: 1 }], { accusedSeat: 1 })]) {
    assert.ok(lines.length > 0 && lines.every((l) => !l.ok && /측정값 없음/.test(l.detail)));
  }
});

test("defenseChatChecks: 지목당한 사람만 쓸 수 있고 시트가 없으며 핀이 맞으면 통과, 하나라도 어긋나면 실패", () => {
  const host = (over = {}) => ({ who: "방장", accused: true, canType: true, sheets: 0, pinSeat: 3, ...over });
  const other = (over = {}) => ({ who: "참가자", accused: false, canType: false, sheets: 0, pinSeat: 3, ...over });
  assert.deepEqual(ids(defenseChatChecks([host(), other()], { accusedSeat: 3 })), { DF1: true, DF2: true });
  assert.equal(ids(defenseChatChecks([host({ canType: false }), other()], { accusedSeat: 3 })).DF1, false);
  assert.equal(ids(defenseChatChecks([host(), other({ canType: true })], { accusedSeat: 3 })).DF1, false);
  assert.equal(ids(defenseChatChecks([host({ sheets: 1 }), other()], { accusedSeat: 3 })).DF2, false);
  assert.equal(ids(defenseChatChecks([host(), other({ pinSeat: null })], { accusedSeat: 3 })).DF2, false);
});

/** 360×560 키보드 닫힘 모양: 시트 윗변 y = 324(방 560 − 시트 236), 글칸·[저장]·[닫기] 가 겹치지 않는다 */
const sheetGood = (over = {}) => ({
  vw: 360,
  vh: 560,
  sheet: rect(10, 324, 340, 236),
  area: rect(22, 380, 316, 84),
  save: rect(244, 500, 96, 48),
  close: rect(296, 336, 44, 44),
  ...over,
});

test("willSheetChecks: 화면 안·겹침 없음·44 이상이면 WF-G1~WF-G4 통과", () => {
  const lines = willSheetChecks(sheetGood());
  assert.deepEqual(lines.map((l) => l.id), ["WF-G1", "WF-G2", "WF-G3", "WF-G4"]);
  assert.deepEqual(ids(lines), { "WF-G1": true, "WF-G2": true, "WF-G3": true, "WF-G4": true });
});

test("WF-G1: 시트 윗변이 화면 위로 나가거나 아랫변이 보이는 높이를 넘으면 실패 (키보드 올림은 vh − K)", () => {
  assert.equal(ids(willSheetChecks(sheetGood({ sheet: rect(10, -4, 340, 236) })))["WF-G1"], false);
  assert.equal(ids(willSheetChecks(sheetGood({ sheet: rect(10, 12, 340, 212) }), { kb: true }))["WF-G1"], true, "윗변 12 는 통과");
  assert.equal(ids(willSheetChecks(sheetGood({ vh: 224, sheet: rect(10, 12, 340, 236) }), { kb: true }))["WF-G1"], false, "키보드 위 영역(224)을 넘는다");
});

test("WF-G1·G4: 시트의 윗부분은 스크롤할 수 있고 글칸과 저장은 처음부터 보인다", () => {
  const result = (area) => ids(willSheetChecks(sheetGood({
    vh: 224, sheet: rect(10, -20, 340, 236), layer: rect(0, 0, 360, 216),
    area, save: rect(244, 156, 96, 48), close: rect(296, -8, 44, 44),
  }), { kb: true }));
  assert.equal(result(rect(22, 46, 316, 98))["WF-G1"], true);
  assert.equal(result(rect(22, 46, 316, 98))["WF-G4"], true);
  assert.equal(result(rect(22, -4, 316, 98))["WF-G4"], false);
});

test("WF-G2: [저장]·[닫기]·글칸이 하나라도 겹치면 실패, 변만 닿으면 통과", () => {
  assert.equal(ids(willSheetChecks(sheetGood({ save: rect(244, 440, 96, 48) })))["WF-G2"], false, "글칸 위로 [저장]가 겹친다");
  assert.equal(ids(willSheetChecks(sheetGood({ close: rect(296, 350, 44, 44) })))["WF-G2"], false, "[닫기]가 글칸과 겹친다");
  assert.equal(ids(willSheetChecks(sheetGood({ save: rect(244, 464, 96, 48) })))["WF-G2"], true, "글칸 아랫변에 닿기만 한다");
});

test("WF-G3: [저장] 높이 44 미만, [닫기] 44 미만이면 실패", () => {
  assert.equal(ids(willSheetChecks(sheetGood({ save: rect(244, 500, 96, 40) })))["WF-G3"], false);
  assert.equal(ids(willSheetChecks(sheetGood({ close: rect(296, 336, 40, 44) })))["WF-G3"], false);
  assert.equal(ids(willSheetChecks(sheetGood({ save: rect(244, 500, 96, 43.6) })))["WF-G3"], true, "0.5px 오차 허용");
});

test("WF-G4: [저장]가 보이는 영역 밖이면 실패", () => {
  assert.equal(ids(willSheetChecks(sheetGood({ save: rect(244, 530, 96, 48) })))["WF-G4"], false, "아랫변 578 > 560");
  assert.equal(ids(willSheetChecks(sheetGood({ vh: 224, sheet: rect(10, 12, 340, 212), area: rect(22, 60, 316, 60), save: rect(244, 170, 96, 48), close: rect(296, 20, 44, 44) }), { kb: true }))["WF-G4"], true);
});

test("willSheetChecks: 측정값이 없으면 통과시키지 않는다", () => {
  const lines = willSheetChecks(null);
  assert.equal(lines.length, 4);
  assert.ok(lines.every((l) => !l.ok && /측정값 없음/.test(l.detail)));
});
