// 결과 화면 E2E 순수 판정 단위 테스트 (11-05). 실행: node --test scripts/e2e/result.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { resultHiddenChecks, resultCardChecks } from "./result.mjs";

test("결과 카드는 장면 뒤 승패, 전원 역할, 한 판 더 순서로 열리고 마감 없이 남는다", () => {
  const shared = { title: "시민 승리", box: { left: 16, right: 374, top: 200, bottom: 600 }, viewportW: 390, panelTop: 612, chat: 1, timers: 0 };
  const victory = { ...shared, roles: [], again: null };
  const roles = { ...shared, roles: [{ seat: "0", text: "정호 마피아" }, { seat: "1", text: "단아 경찰" }], again: { width: 300, height: 56 }, log: 1, home: "lobby" };
  const input = {
    winner: "citizenWin", victory, roles, endsAt: null, stayed: true, chatEcho: true, recall: [{ title: "caught|마피아를 잡았다", summary: false }],
    seats: [{ seat: 0, nickname: "정호", job: "mafia" }, { seat: 1, nickname: "단아", job: "police" }],
  };
  const fails = (overrides = {}) => resultCardChecks({ ...input, ...overrides }).filter((line) => !line.ok).map((line) => line.id);
  assert.deepEqual(fails(), []);
  assert.deepEqual(fails({ recall: [] }), ["RS0"]);
  assert.deepEqual(fails({ recall: [{ title: "caught|", summary: false }] }), ["RS0"]);
  assert.deepEqual(fails({ victory: { ...victory, roles: roles.roles } }), ["RS1"]);
  assert.deepEqual(fails({ roles: { ...roles, roles: [{ seat: "0", text: "정호 경찰" }, roles.roles[1]] } }), ["RS2"]);
  assert.deepEqual(fails({ roles: { ...roles, box: { ...roles.box, bottom: 614 } } }), ["RS3"]);
  assert.deepEqual(fails({ endsAt: 9300 }), ["RS4"]);
  assert.deepEqual(fails({ stayed: false }), ["RS4"]);
  assert.deepEqual(fails({ roles: { ...roles, again: null } }), ["RS7"]);
  assert.deepEqual(fails({ roles: { ...roles, home: "leave" } }), ["RS7"]);
  assert.deepEqual(fails({ chatEcho: false }), ["RS8"]);
});

// ---------- 18.1 결과 화면 기록 숨김 (RH1~RH4, UI-SPEC E1·E2) ----------
const SENT = ["오늘 밤은 조용히 정해요", "나는 유령이에요 억울해요"];
const hiddenGood = () => ({ tabs: 0, tabRows: 0, bodies: 0, chLines: 0, domText: "시민 승리 전체 대화 안녕하세요", expanded: false, panelH: 208, roomH: 664 });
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

test("RH4: 확장 상태이거나 패널 높이가 208 ±1 이 아니면 RH4 만 실패한다", () => {
  assert.deepEqual(rhFailing({ expanded: true }), ["RH4"]);
  assert.deepEqual(rhFailing({ panelH: 188 }), ["RH4"]);
  assert.deepEqual(rhFailing({ panelH: 209 }), []);
  assert.deepEqual(rhFailing({ panelH: 210 }), ["RH4"]);
  assert.deepEqual(rhFailing({ panelH: 274, tools: true }), []);
  assert.deepEqual(rhFailing({ panelH: 208, tools: true }), ["RH4"]);
});

test("RH4: 높이 640 이하의 방은 기록이 줄어 152(도구 줄이 있으면 218)여야 한다", () => {
  assert.deepEqual(rhFailing({ roomH: 640, panelH: 152 }), []);
  assert.deepEqual(rhFailing({ roomH: 640, panelH: 218, tools: true }), []);
  assert.deepEqual(rhFailing({ roomH: 640, panelH: 208 }), ["RH4"]);
  assert.deepEqual(rhFailing({ roomH: 641, panelH: 152 }), ["RH4"]);
});

test("resultHiddenChecks: 입력이 없거나 값이 비면 측정값 없음으로 실패한다", () => {
  for (const r of resultHiddenChecks(null)) {
    assert.equal(r.ok, false);
    assert.match(r.detail, /측정값 없음/);
  }
  assert.deepEqual(rhFailing({ tabs: undefined }), ["RH1"]);
  assert.deepEqual(rhFailing({ expanded: null }), ["RH4"]);
  assert.deepEqual(rhFailing({ panelH: Number.NaN }), ["RH4"]);
  assert.deepEqual(rhFailing({ roomH: undefined }), ["RH4"]);
});
