// 결과 화면 E2E 순수 판정 단위 테스트 (11-05). 실행: node --test scripts/e2e/result.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as resultMod from "./result.mjs";
import { READY_PILL, SHORT_PHONE_H, rematchChecks, RESULT_JOB_OUTFIT, RESULT_MARKERS, RESULT_PANEL_H, RESULT_WIN_TITLE, resultHiddenChecks, resultSkipChecks, resultStageChecks, timedResultChecks } from "./result.mjs";

test("시간제 결과는 승리 발표와 전원 역할의 같은 카드, 닫히기 직전 유지, 결과 채팅을 확인한다", () => {
  const shared = { title: "시민 승리", anchor: { left: 16, width: 358, bottom: 600 }, panelTop: 612, chat: 1, forbidden: [] };
  const victory = { ...shared, roles: [] };
  const roles = { ...shared, roles: [{ seat: "0", text: "정호 마피아" }, { seat: "1", text: "단아 경찰" }], gaugeVisible: true, visibleSeconds: false };
  const input = {
    winner: "citizenWin", victory, roles, duration: 9300, beforeLobby: true, chatEcho: true,
    seats: [{ seat: 0, nickname: "정호", job: "mafia" }, { seat: 1, nickname: "단아", job: "police" }],
  };
  const fails = (overrides = {}) => timedResultChecks({ ...input, ...overrides }).filter((line) => !line.ok).map((line) => line.id);
  assert.deepEqual(fails(), []);
  assert.deepEqual(fails({ victory: { ...victory, roles: roles.roles } }), ["RS1"]);
  assert.deepEqual(fails({ roles: { ...roles, roles: [{ seat: "0", text: "정호 경찰" }, roles.roles[1]] } }), ["RS2"]);
  assert.deepEqual(fails({ roles: { ...roles, anchor: { ...roles.anchor, bottom: 613 } } }), ["RS3"]);
  assert.deepEqual(fails({ beforeLobby: false }), ["RS4"]);
  assert.deepEqual(fails({ roles: { ...roles, visibleSeconds: true } }), ["RS4"]);
  assert.deepEqual(fails({ roles: { ...roles, forbidden: ["다음 판"] } }), ["RS7"]);
  assert.deepEqual(fails({ chatEcho: false }), ["RS8"]);
});

// 4명판 시민 승: 좌석 0 마피아(진 팀) · 1 시민 · 2 경찰 · 3 의사
const good = () => ({
  winner: "citizenWin",
  header: "시민 승리",
  chips: 4,
  seats: 4,
  dimmed: [0],
  loserSeats: [0],
  costumes: { 0: "mafia", 1: "coat", 2: "police", 3: "doctor" },
  jobBySeat: { 0: "mafia", 1: "citizen", 2: "police", 3: "doctor" },
  // 18.1-17: 판이 끝났을 때 탈락한 좌석(없음)과 유령 그림 훅(window.__mfGhosts 사본)
  deadSeats: [],
  ghosts: { seats: [], ready: true },
  panel: 274,
  panelWant: 274,
  stageBottom: 390,
  roomH: 664,
  hasLegacy: [],
  chatEcho: true,
  // 18.1-16: 최종 상태에 닿은 때의 제목 · 3초 뒤 제목 · 시상 표식(패·[넘기기]·진행 숫자) 수
  hold: { title: "시민 승리", later: "시민 승리", marks: 0 },
});
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));
/** 한 값만 바꿔 어떤 항목이 실패하는지 본다 */
const failing = (over) => resultStageChecks({ ...good(), ...over }).filter((r) => !r.ok).map((r) => r.id);

test("resultStageChecks: 정상 입력은 RS1~RS8·RS10 이 모두 통과한다", () => {
  const rows = resultStageChecks(good());
  assert.deepEqual(rows.map((r) => r.id), ["RS1", "RS2", "RS3", "RS4", "RS5", "RS6", "RS7", "RS8", "RS10"]);
  for (const r of rows) assert.equal(r.ok, true, `${r.id}: ${r.detail}`);
  assert.equal(resultStageChecks({ ...good(), winner: "mafiaWin", header: "마피아 승리", dimmed: [1, 2, 3], loserSeats: [1, 2, 3], hold: { title: "마피아 승리", later: "마피아 승리", marks: 0 } }).every((r) => r.ok), true);
});

test("RS1: 헤더가 승리 한 줄이 아니면 RS1 만 실패한다", () => {
  assert.deepEqual(failing({ header: "결과" }), ["RS1"]);
  assert.deepEqual(failing({ header: "마피아 승리" }), ["RS1"]);
  assert.match(resultStageChecks({ ...good(), header: "결과" })[0].detail, /결과/);
});

test("RS2: 칩 수가 참가자 수와 다르면 RS2 만 실패한다", () => {
  assert.deepEqual(failing({ chips: 3 }), ["RS2"]);
  assert.deepEqual(failing({ chips: 5 }), ["RS2"]);
});

test("RS3: 어두운 좌석 집합이 진 팀과 다르면 RS3 만 실패한다 (많아도 적어도)", () => {
  assert.deepEqual(failing({ dimmed: [] }), ["RS3"]);
  assert.deepEqual(failing({ dimmed: [0, 1] }), ["RS3"]);
  assert.deepEqual(failing({ dimmed: [1] }), ["RS3"]);
});

test("RS4: 의상이 직업 표와 다르거나 빠지거나 남으면 RS4 만 실패한다", () => {
  assert.deepEqual(failing({ costumes: { 0: "coat", 1: "coat", 2: "police", 3: "doctor" } }), ["RS4"]);
  assert.deepEqual(failing({ costumes: { 0: "mafia", 1: "coat", 2: "police" } }), ["RS4"]);
  assert.deepEqual(failing({ costumes: { 0: "mafia", 1: "coat", 2: "police", 3: "doctor", 4: "coat" } }), ["RS4"]);
  assert.deepEqual(failing({ jobBySeat: { 0: "wizard", 1: "citizen", 2: "police", 3: "doctor" } }), ["RS4"]);
});

test("RS4(18.1-17): 산 좌석만 직업 의상, 탈락 좌석은 의상 없이 유령 훅 seats 에 있으면 통과한다", () => {
  const dead = { deadSeats: [2], costumes: { 0: "mafia", 1: "coat", 3: "doctor" }, ghosts: { seats: [2], ready: true } };
  assert.deepEqual(failing(dead), []);
});

test("RS4(18.1-17): 탈락 좌석에 의상이 있으면 실패, 유령 훅 seats 에 없거나 ready 거짓이면 실패, 훅이 없으면 측정값 없음", () => {
  const base = { deadSeats: [2], costumes: { 0: "mafia", 1: "coat", 3: "doctor" }, ghosts: { seats: [2], ready: true } };
  assert.deepEqual(failing({ ...base, costumes: { ...base.costumes, 2: "police" } }), ["RS4"]);
  assert.deepEqual(failing({ ...base, ghosts: { seats: [], ready: true } }), ["RS4"]);
  assert.deepEqual(failing({ ...base, ghosts: { seats: [2], ready: false } }), ["RS4"]);
  assert.deepEqual(failing({ ...base, costumes: { 0: "mafia", 1: "coat" } }), ["RS4"]); // 산 좌석 3 의 의상이 빠짐
  const rows = resultStageChecks({ ...good(), ...base, ghosts: null });
  assert.match(rows.find((r) => r.id === "RS4").detail, /측정값 없음/);
});

test("RS5: 패널 높이가 274(기록 144 + 도구·입력 130) ±1 이 아니면 RS5 만 실패한다", () => {
  assert.deepEqual(failing({ panel: 276, stageBottom: 388 }), ["RS5"]);
  assert.deepEqual(failing({ panel: 275, stageBottom: 389 }), []); // ±1 안
  assert.equal(RESULT_PANEL_H, 274);
  // panelWant 없이도 실제 방 높이에 맞춰 검사한다.
  for (const [roomH, panel] of [[568, 246], [600, 250], [664, 274], [844, 274]]) {
    const ok = { ...good(), panelWant: undefined, roomH, panel, stageBottom: roomH - panel };
    assert.deepEqual(resultStageChecks(ok).filter((r) => !r.ok), [], `방 ${roomH}`);
    assert.deepEqual(resultStageChecks({ ...ok, panel: 188, stageBottom: roomH - 188 }).filter((r) => !r.ok).map((r) => r.id), ["RS5"], `방 ${roomH} 옛 188`);
    assert.deepEqual(resultStageChecks({ ...ok, panel: 244, stageBottom: roomH - 244 }).filter((r) => !r.ok).map((r) => r.id), ["RS5"], `방 ${roomH} 옛 244`);
  }
});

test("RS6: 스테이지 아래 끝이 방 높이 − 패널과 다르면 RS6 만 실패한다", () => {
  assert.deepEqual(failing({ stageBottom: 498 }), ["RS6"]);
  assert.deepEqual(failing({ stageBottom: 391 }), []); // ±1 안
});

test("RS7: 옛 요소가 하나라도 남으면 RS7 만 실패하고 이름을 알려 준다", () => {
  assert.deepEqual(failing({ hasLegacy: [".mf-result__grid", "[처음으로]"] }), ["RS7"]);
  assert.match(resultStageChecks({ ...good(), hasLegacy: ["[처음으로]"] })[6].detail, /\[처음으로\]/);
});

test("RS8: 보낸 채팅 한 줄이 보이지 않으면 RS8 만 실패한다", () => {
  assert.deepEqual(failing({ chatEcho: false }), ["RS8"]);
});

test("RS10(18.1-16): 최종 상태에 닿은 뒤 제목이 승패 사본이고 3초 뒤에도 같으며 시상 표식이 0 이어야 통과한다", () => {
  assert.deepEqual(failing({ hold: { title: "시상식", later: "시상식", marks: 0 } }), ["RS10"]); // 시상식 제목이 덮음
  assert.deepEqual(failing({ hold: { title: "결과", later: "결과", marks: 0 } }), ["RS10"]); // 승패로 안 바뀜
  assert.deepEqual(failing({ hold: { title: "시민 승리", later: "시상식", marks: 0 } }), ["RS10"]); // 나중에 시상식으로 바뀜
  assert.deepEqual(failing({ hold: { title: "시민 승리", later: "결과", marks: 0 } }), ["RS10"]);
  assert.deepEqual(failing({ hold: { title: "마피아 승리", later: "마피아 승리", marks: 0 } }), ["RS10"]); // 승자가 다름(good 은 시민 승)
  assert.deepEqual(failing({ hold: { title: "시민 승리", later: "시민 승리", marks: 1 } }), ["RS10"]); // 패 하나
  assert.match(resultStageChecks({ ...good(), hold: { title: "시민 승리", later: "시민 승리", marks: 2 } }).find((r) => r.id === "RS10").detail, /2/);
});

test("측정값이 없으면 조용히 통과하지 않고 해당 항목이 `측정값 없음` 으로 실패한다", () => {
  const rows = byId(resultStageChecks({}));
  for (const id of ["RS1", "RS2", "RS3", "RS4", "RS5", "RS6", "RS7", "RS8", "RS10"]) {
    assert.equal(rows[id].ok, false, id);
    assert.match(rows[id].detail, /측정값 없음/);
  }
  assert.match(resultStageChecks({ ...good(), chips: undefined })[1].detail, /측정값 없음\(chips/);
  assert.match(resultStageChecks({ ...good(), dimmed: undefined })[2].detail, /측정값 없음\(dimmed/);
  assert.match(resultStageChecks(undefined)[0].detail, /측정값 없음/);
});

test("resultSkipChecks: 연출 구간에서 탭하면 light 이후 · 전원 칩, 구간을 놓쳤거나 점프하지 않았으면 실패", () => {
  assert.equal(resultSkipChecks({ before: { stage: "flip", chips: 2 }, after: { stage: "light", chips: 4 }, seats: 4 }).ok, true);
  assert.equal(resultSkipChecks({ before: { stage: "gather", chips: 0 }, after: { stage: "announce", chips: 4 }, seats: 4 }).ok, true);
  assert.equal(resultSkipChecks({ before: { stage: "flip", chips: 2 }, after: { stage: "flip", chips: 2 }, seats: 4 }).ok, false);
  assert.equal(resultSkipChecks({ before: { stage: "flip", chips: 2 }, after: { stage: "light", chips: 3 }, seats: 4 }).ok, false);
  const missed = resultSkipChecks({ before: { stage: "final", chips: 4 }, after: { stage: "final", chips: 4 }, seats: 4 });
  assert.equal(missed.ok, false);
  assert.match(missed.detail, /측정값 없음/);
  assert.match(resultSkipChecks({}).detail, /측정값 없음/);
});

test("상수: 표식 목록·승리 한 줄·직업 의상 표", () => {
  assert.deepEqual([...RESULT_MARKERS], ["data-result-stage", "data-result-panel", "data-result-announce", "__mfResult", "data-result-tab", "data-result-dot", "data-result-divider", "data-ready-pill", "data-ready", "data-ready-count", "data-bench-view"]);
  assert.deepEqual({ ...RESULT_WIN_TITLE }, { citizenWin: "시민 승리", mafiaWin: "마피아 승리" });
  assert.deepEqual({ ...RESULT_JOB_OUTFIT }, { mafia: "mafia", police: "police", doctor: "doctor", citizen: "coat" });
});

test("RESULT_MARKERS 에 탭 표식이 더해졌다", () => {
  for (const m of ["data-result-tab", "data-result-dot", "data-result-divider"]) assert.ok(RESULT_MARKERS.includes(m), m);
});

// ---------- 18.1-16 시상식 삭제 (0083-7) ----------
test("시상식 판정·읽기·기하 상수는 내보내지 않는다 — 단계 판정·건너뛰기 판정·가운데 알림 표식은 남는다", () => {
  for (const gone of ["awardChecks", "readAwardState", "AWARD_PLATE", "AWARD_CEREMONY_TITLE"]) assert.equal(Object.hasOwn(resultMod, gone), false, gone);
  for (const kept of ["resultStageChecks", "resultSkipChecks", "readResultStage", "resultHiddenChecks", "rematchChecks", "readRematchState"]) assert.equal(typeof resultMod[kept], "function", kept);
  for (const m of ["data-result-stage", "data-result-announce", "__mfResult"]) assert.ok(RESULT_MARKERS.includes(m), m);
  for (const m of RESULT_MARKERS) assert.equal(/award|float-count/.test(m), false, m);
});

// ---------- 11-12: 다시 하기 (rematchChecks RM1~RM12) ----------
// 방장 360×560 + 손님 430×932. 5명판(방장·봇·손님 셋) 중 둘이 준비 → 참가자 4, 쉬는 사람 1.
const rmGood = () => ({
  dockWidth: 360,
  pillBox: { width: 96, height: 44 },
  pillAboveLog: true,
  inputWidth: 276,
  guestPill: { before: { ready: "false", pressed: "false" }, after: { ready: "true", pressed: "true" } },
  count: { text: "2/5", dim: true, disabled: true },
  countWant: { n: 2, m: 5, minPlayers: 4 },
  countFull: { text: "4/5", dim: false, disabled: false },
  countFullWant: { n: 4, m: 5, minPlayers: 4 },
  toast: "4명부터 시작해요",
  minPlayers: 4,
  roundUnchanged: true,
  sheet: { title: "이번 판은 쉬어요", buttons: ["시작", "취소"], faces: 1, extraText: "" },
  restingWant: 1,
  round: { before: 1, after: 2, phases: ["assigning", "assigning", "assigning"] },
  benchView: true,
  bench: { timers: 0, chatInputs: 0, floats: 0, text: "이번 판은 쉬어요", buttons: ["나가기"] },
  looks: { 2: "noir" },
  looksWant: { 2: "noir" },
  chat: { before: 1, old: 0 },
  sat: { seats: [4], want: [4], chipsOnSat: 0, chips: 4, participants: 4 },
  afterLight: { pillActive: true, marks: 0 },
  early: { disabled: true },
});
const rmFailing = (over) => rematchChecks({ ...rmGood(), ...over }).filter((r) => !r.ok).map((r) => r.id);

test("READY_PILL: 알약 96×44, 입력줄 여백 84(보내기 44)", () => {
  assert.deepEqual({ ...READY_PILL }, { w: 96, h: 44, inputExtra: 84 });
});

test("rematchChecks: 정상 입력은 RM1~RM12 가 모두 통과한다", () => {
  const rows = rematchChecks(rmGood());
  assert.deepEqual(rows.map((r) => r.id), ["RM1", "RM2", "RM3", "RM4", "RM5", "RM6", "RM7", "RM8", "RM9", "RM10", "RM11", "RM12"]);
  for (const r of rows) assert.equal(r.ok, true, `${r.id}: ${r.detail}`);
});

test("RM1: 채팅 위 알약 96×44 ±1, 입력칸은 채팅 폭 − 84 ±2", () => {
  assert.deepEqual(rmFailing({ pillBox: { width: 100, height: 44 } }), ["RM1"]);
  assert.deepEqual(rmFailing({ pillBox: { width: 96, height: 48 } }), ["RM1"]);
  assert.deepEqual(rmFailing({ pillAboveLog: false }), ["RM1"]);
  assert.deepEqual(rmFailing({ pillAboveLog: undefined }), ["RM1"]);
  assert.deepEqual(rmFailing({ inputWidth: 280 }), ["RM1"]);
  assert.deepEqual(rmFailing({ inputWidth: 277.5, pillBox: { width: 96.9, height: 44.9 } }), []);
  assert.deepEqual(rmFailing({ dockWidth: 430, inputWidth: 346 }), []);
  assert.deepEqual(rmFailing({ dockWidth: 430, inputWidth: 352 }), ["RM1"]);
});

test("RM2: 손님 토글 전후로 data-ready 와 aria-pressed 가 반대로 바뀌고 서로 같다", () => {
  assert.deepEqual(rmFailing({ guestPill: { before: { ready: "false", pressed: "false" }, after: { ready: "false", pressed: "false" } } }), ["RM2"]);
  assert.deepEqual(rmFailing({ guestPill: { before: { ready: "false", pressed: "false" }, after: { ready: "true", pressed: "false" } } }), ["RM2"]);
  assert.deepEqual(rmFailing({ guestPill: { before: { ready: "true", pressed: "true" }, after: { ready: "false", pressed: "false" } } }), []);
});

test("RM3: 방장 data-ready-count 가 'n/m' 꼴이고 준비 상태와 같다 — n < 최소면 흐림, 이상이면 흐림 없음", () => {
  assert.deepEqual(rmFailing({ count: { text: "2 / 5", dim: true, disabled: true } }), ["RM3"]); // 꼴이 다르다
  assert.deepEqual(rmFailing({ count: { text: "3/5", dim: true, disabled: true } }), ["RM3"]); // 값이 다르다
  assert.deepEqual(rmFailing({ count: { text: "2/5", dim: false, disabled: false } }), ["RM3"]); // 4 미만인데 흐리지 않다
  assert.deepEqual(rmFailing({ countFull: { text: "4/5", dim: true, disabled: true } }), ["RM3"]); // 4 이상인데 흐리다
  assert.deepEqual(rmFailing({ countFull: { text: "4/6", dim: false, disabled: false } }), ["RM3"]);
});

test("RM4: 4명 미만에서 방장이 탭하면 토스트 '4명부터 시작해요' 만 — 판은 시작하지 않는다", () => {
  assert.deepEqual(rmFailing({ toast: "" }), ["RM4"]);
  assert.deepEqual(rmFailing({ toast: "5명부터 시작해요" }), ["RM4"]);
  assert.deepEqual(rmFailing({ roundUnchanged: false }), ["RM4"]);
});

test("RM5: 쉬게 될 사람이 있으면 시트가 뜨고 얼굴 수 = 쉬는 사람 수, 글은 '이번 판은 쉬어요' 하나 + [시작][취소]", () => {
  assert.deepEqual(rmFailing({ sheet: { ...rmGood().sheet, faces: 2 } }), ["RM5"]);
  assert.deepEqual(rmFailing({ sheet: { ...rmGood().sheet, title: "쉬어요" } }), ["RM5"]);
  assert.deepEqual(rmFailing({ sheet: { ...rmGood().sheet, buttons: ["취소", "시작"] } }), ["RM5"]);
  assert.deepEqual(rmFailing({ sheet: { ...rmGood().sheet, extraText: "하준" } }), ["RM5"]); // 이름 글자가 보인다
  assert.deepEqual(rmFailing({ sheet: null }), ["RM5"]);
});

test("RM6: 시작 뒤 참가자 round 가 이전 + 1 이고 단계가 assigning, 쉬는 페이지에 BenchView", () => {
  assert.deepEqual(rmFailing({ round: { before: 1, after: 1, phases: ["assigning"] } }), ["RM6"]);
  assert.deepEqual(rmFailing({ round: { before: 1, after: 2, phases: ["assigning", "ended"] } }), ["RM6"]);
  assert.deepEqual(rmFailing({ benchView: false }), ["RM6"]);
});

test("RM7: 쉬는 페이지에 타이머·채팅 입력·떠 있는 버튼·꾸미기가 없고 글은 한 줄 + [나가기]", () => {
  assert.deepEqual(rmFailing({ bench: { ...rmGood().bench, timers: 1 } }), ["RM7"]);
  assert.deepEqual(rmFailing({ bench: { ...rmGood().bench, chatInputs: 1 } }), ["RM7"]);
  assert.deepEqual(rmFailing({ bench: { ...rmGood().bench, floats: 1 } }), ["RM7"]);
  assert.deepEqual(rmFailing({ bench: { ...rmGood().bench, text: "대기실" } }), ["RM7"]);
  assert.deepEqual(rmFailing({ bench: { ...rmGood().bench, buttons: ["나가기", "꾸미기"] } }), ["RM7"]);
});

test("RM8: 시작 전에 고른 look 이 새 판에서도 같다", () => {
  assert.deepEqual(rmFailing({ looks: { 2: "coat" } }), ["RM8"]);
  assert.deepEqual(rmFailing({ looks: {} }), ["RM8"]);
  assert.deepEqual(rmFailing({ looksWant: {} }), ["RM8"]); // 기대가 비면 검사가 비어 있다
});

test("RM9: 새 판 기록 칸에 이전 판 채팅 본문이 0줄 (이전에는 있었다)", () => {
  assert.deepEqual(rmFailing({ chat: { before: 1, old: 1 } }), ["RM9"]);
  assert.deepEqual(rmFailing({ chat: { before: 0, old: 0 } }), ["RM9"]); // 보낸 줄이 없었으면 검사가 비어 있다
});

test("RM10: 다음 결과에서 쉬었던 사람이 sat 이고 칩이 없다 (칩 수 = 참가자 수)", () => {
  assert.deepEqual(rmFailing({ sat: { ...rmGood().sat, seats: [] } }), ["RM10"]);
  assert.deepEqual(rmFailing({ sat: { ...rmGood().sat, seats: [3] } }), ["RM10"]);
  assert.deepEqual(rmFailing({ sat: { ...rmGood().sat, chipsOnSat: 1 } }), ["RM10"]);
  assert.deepEqual(rmFailing({ sat: { ...rmGood().sat, chips: 5 } }), ["RM10"]);
});

test("RM11(18.1-16): 승리 조명 뒤 알약이 활성이고 시상 표식(패·[넘기기]·진행 숫자)이 없다", () => {
  assert.deepEqual(rmFailing({ afterLight: { pillActive: false, marks: 0 } }), ["RM11"]);
  assert.deepEqual(rmFailing({ afterLight: { pillActive: true, marks: 1 } }), ["RM11"]);
  assert.deepEqual(rmFailing({ afterLight: { pillActive: true } }), ["RM11"]); // 표식 수를 못 읽음
  assert.deepEqual(rmFailing({ ceremony: { pillActive: true, plateVsPill: false, skipVsPill: false }, afterLight: undefined }), ["RM11"]); // 옛 입력 모양은 측정값 없음
});

test("RM12: 승리 조명 전에는 알약이 비활성(aria-disabled)", () => {
  assert.deepEqual(rmFailing({ early: { disabled: false } }), ["RM12"]);
});

test("rematchChecks: 측정값이 없으면 조용히 통과하지 않고 측정값 없음으로 실패한다", () => {
  const rows = rematchChecks({});
  assert.equal(rows.length, 12);
  for (const r of rows) {
    assert.equal(r.ok, false, r.id);
    assert.match(r.detail, /측정값 없음/, r.id);
  }
  assert.match(rematchChecks(undefined)[0].detail, /측정값 없음/);
});

test("RESULT_MARKERS: 다시 하기 표식 4개가 더해져 있다 (11-12)", () => {
  for (const m of ["data-ready-pill", "data-ready", "data-ready-count", "data-bench-view"]) assert.equal(RESULT_MARKERS.includes(m), true, m);
});

test("SHORT_PHONE_H: 방 틀 높이 575 미만이 짧은 폰(14-08 UI#14)", () => {
  assert.equal(SHORT_PHONE_H, 575);
});

// ---------- 18.1 결과 화면 기록 숨김 (RH1~RH4, UI-SPEC E1·E2) ----------
const SENT = ["오늘 밤은 조용히 정해요", "나는 유령이에요 억울해요"];
const hiddenGood = () => ({ tabs: 0, tabRows: 0, bodies: 0, chLines: 0, domText: "시민 승리 전체 대화 안녕하세요", expanded: "false", panelH: 274 });
const rhFailing = (over, sent = SENT) => resultHiddenChecks({ ...hiddenGood(), ...over }, { sent }).filter((r) => !r.ok).map((r) => r.id);

test("resultHiddenChecks: 정상 입력은 RH1~RH4 가 모두 통과한다", () => {
  const rows = resultHiddenChecks(hiddenGood(), { sent: SENT });
  assert.deepEqual(rows.map((r) => r.id), ["RH1", "RH2", "RH3", "RH4"]);
  for (const r of rows) assert.equal(r.ok, true, `${r.id}: ${r.detail}`);
});

test("RH1: 탭 단추가 하나라도 있거나 탭 행이 있으면 RH1 만 실패한다", () => {
  assert.deepEqual(rhFailing({ tabs: 1 }), ["RH1"]);
  assert.deepEqual(rhFailing({ tabRows: 1 }), ["RH1"]);
});

test("RH2: 기록 본문이 하나라도 있으면 RH2 만 실패한다", () => {
  assert.deepEqual(rhFailing({ bodies: 1 }), ["RH2"]);
});

test("RH3: 마피아·유령 줄이 있거나 보낸 문장이 화면 글자에 있으면 RH3 만 실패한다, 결과 줄에는 문장을 싣지 않는다", () => {
  assert.deepEqual(rhFailing({ chLines: 1 }), ["RH3"]);
  assert.deepEqual(rhFailing({ domText: `시민 승리 ${SENT[0]}` }), ["RH3"]);
  assert.deepEqual(rhFailing({ domText: `시민 승리 ${SENT[1]}` }), ["RH3"]);
  const row = resultHiddenChecks({ ...hiddenGood(), domText: `끝 ${SENT[1]}` }, { sent: SENT }).find((r) => r.id === "RH3");
  assert.ok(!row.detail.includes(SENT[1]));
  assert.deepEqual(rhFailing({ domText: `끝 ${SENT[1]}` }, []), []);
});

test("RH4: 확장 상태이거나 패널 높이가 274 ±1 이 아니면 RH4 만 실패한다", () => {
  assert.deepEqual(rhFailing({ expanded: "true" }), ["RH4"]);
  assert.deepEqual(rhFailing({ panelH: 188 }), ["RH4"]);
  assert.deepEqual(rhFailing({ panelH: 275 }), []);
  assert.deepEqual(rhFailing({ panelH: 276 }), ["RH4"]);
});

test("resultHiddenChecks: 입력이 없거나 값이 비면 측정값 없음으로 실패한다", () => {
  for (const r of resultHiddenChecks(null)) {
    assert.equal(r.ok, false);
    assert.match(r.detail, /측정값 없음/);
  }
  assert.deepEqual(rhFailing({ tabs: undefined }), ["RH1"]);
  assert.deepEqual(rhFailing({ expanded: null }), ["RH4"]);
  assert.deepEqual(rhFailing({ panelH: Number.NaN }), ["RH4"]);
});
