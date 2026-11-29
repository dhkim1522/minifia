// 11페이즈 결과 화면 E2E 판정·읽기 (11-05, 결정 D-1·D-11·D-25, UI-SPEC A-1·A-5).
// 흐름 본문(resultFlow)은 flows.mjs 에 있고, 이 파일은 순수 검사 함수와 페이지 읽기 도우미만 둔다(flows.mjs 가 이미 3천 줄이다).
import { DISCUSSION_LOG_H, GAME_PANEL_EXTRA, discussionLogHeight, gamePanelHeight } from "./lib.mjs";

/** 결과 화면이 더한 DOM 표식·훅 이름. test/unit/e2eContract.test.ts 가 각각이 git 추적 src/ 파일에 실제로 있는지 확인한다(이름 오타 방지). */
export const RESULT_MARKERS = Object.freeze([
  "data-result-stage", // 결과 단계
  "data-result-panel", // 아래 채팅 패널
  "data-result-summary-step", // 하단 승리·역할 카드
  "__mfResult", // 결과 연출 테스트 훅
  "data-ready-pill", // 공용 도구 줄 오른쪽 다시 하기 알약
  "data-ready", // 손님 알약 data-ready="true|false" (11-12)
  "data-ready-count", // 방장 알약 data-ready-count="n/m" (11-12)
  "data-bench-view", // 쉬는 사람 전용 화면 (11-12)
]);

/** 결과 카드의 승리 문구 (src/game/verdict.ts RESULT_TEXT.title 의 사본) */
export const RESULT_WIN_TITLE = Object.freeze({ citizenWin: "시민 승리", mafiaWin: "마피아 승리" });

/** 결과 화면 아래 패널은 공용 기록, 도구 줄과 입력줄을 쓴다. */
export const RESULT_PANEL_H = DISCUSSION_LOG_H + GAME_PANEL_EXTRA.talk;
/** 다시 하기 알약은 도구 줄 오른쪽에 있다. 입력줄 밖의 폭은 보내기 44 + 간격 6 + 바깥 여백과 안쪽 여백 양쪽 17씩이다. */
export const READY_PILL = Object.freeze({ w: 96, h: 44, inputExtra: 84 });

const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const result = (id, label, bad) => ({ id, label, ok: bad.length === 0, detail: bad.length === 0 ? "" : bad.join("; ") });
const noMeasure = (id, label, what) => result(id, label, [`측정값 없음(${what})`]);

export const RESULT_WINNER_MS = 1300;
export const RESULT_ROLES_MS = 8000;
const RESULT_READ_TIMEOUT = 6000;
// 시간제 결과는 채팅 기록 아래 입력줄(60px)과 하단 여백(4px)만 둔다.
const TIMED_CHAT_FOOTER = 64;
const TIMED_CHAT_SHORT_VIEWPORT = 640;
const TIMED_CHAT_SHORT_LOG = 88;

/** 정해진 시간 동안만 열리는 결과 단계의 카드와 하단 조작을 한 번에 읽는다. */
export async function readTimedResult(page, stage) {
  const selector = `[data-result-stage="${stage}"] [data-result-summary-step="${stage}"]`;
  await page.locator(selector).waitFor({ state: "visible", timeout: RESULT_READ_TIMEOUT });
  return page.locator(selector).evaluate((summary) => {
    const root = summary.closest(".mf-result");
    const bounds = summary.getBoundingClientRect();
    const panel = root.querySelector("[data-result-panel]");
    const clean = (value) => value?.replace(/\s+/g, " ").trim() ?? "";
    const rows = [...summary.querySelectorAll("[data-result-role-row]")];
    const timer = summary.querySelector('[role="timer"]');
    const gauge = timer?.getBoundingClientRect();
    const forbidden = [...root.querySelectorAll("button")].filter((button) => {
      const label = clean(button.getAttribute("aria-label") ?? button.textContent);
      return /메인으로|처음으로|다음 판|다시 하기|꾸미기|옷장/.test(label) || button.matches('[data-ready-pill], [data-float="dress"]');
    });
    return {
      title: clean(summary.querySelector("h1")?.textContent),
      anchor: { left: bounds.left, width: bounds.width, bottom: bounds.bottom },
      panelTop: panel?.getBoundingClientRect().top ?? null,
      roles: rows.map((row) => ({ seat: row.getAttribute("data-result-role-row"), text: clean(row.textContent) })),
      gaugeVisible: !!gauge && gauge.width > 0 && gauge.height > 0,
      visibleSeconds: [...summary.children].some((child) => child.tagName !== "OL" && /\d+초/.test(child.innerText)),
      chat: root.querySelectorAll("[data-chat-input]").length,
      legacyMarks: root.ownerDocument.querySelectorAll("[data-world-stage] :is([data-role-chip], .mv-tag__done)").length,
      headerText: clean(root.querySelector(".mf-result__header h1")?.textContent),
      forbidden: forbidden.map((button) => clean(button.getAttribute("aria-label") ?? button.textContent)),
    };
  });
}

export function timedResultChecks({ winner, seats, victory, roles, duration, beforeLobby, chatEcho } = {}) {
  const anchor = victory?.anchor;
  const later = roles?.anchor;
  const stable = (a, b) => isNum(a) && isNum(b) && Math.abs(a - b) <= 1;
  const outcome = RESULT_WIN_TITLE[winner];
  const roleNames = { citizen: "시민", mafia: "마피아", police: "경찰", doctor: "의사" };
  const rowsMatch = Array.isArray(seats) && seats.length > 0 && roles?.roles?.length === seats.length && seats.every(({ seat, nickname, job }) =>
    nickname && Object.hasOwn(roleNames, job) && roles.roles.some((row) =>
      row.seat === String(seat) && row.text.includes(nickname) && row.text.includes(roleNames[job])));
  const aligned = anchor && later && ["left", "width", "bottom"].every((key) => stable(anchor[key], later[key]));
  const aboveChat = [victory, roles].every((frame) => isNum(frame?.panelTop) && frame.anchor?.bottom <= frame.panelTop + 1);
  const resultOnly = [victory, roles].every((frame) => frame?.chat === 1 && frame.forbidden?.length === 0);
  const removed = [victory, roles].every((frame) => frame?.legacyMarks === 0 && frame.headerText === "");
  return [
    result("RS1", "승리 카드가 역할 공개보다 먼저 나타난다", outcome && victory?.title === outcome && victory.roles?.length === 0 ? [] : [`승리 문구 '${victory?.title ?? ""}', 먼저 나온 역할 ${victory?.roles?.length ?? "없음"}`]),
    result("RS2", "같은 승리 진영 아래 실제 참가자 전원의 이름과 역할이 보인다", outcome && roles?.title === outcome && rowsMatch ? [] : [`승리 문구 '${roles?.title ?? ""}', 역할 ${roles?.roles?.length ?? 0}개 / 참가자 ${seats?.length ?? 0}명 또는 역할 불일치`]),
    result("RS3", "두 결과 카드의 위치와 폭이 같고 채팅을 가리지 않는다", aligned && aboveChat ? [] : [`승리 ${JSON.stringify(anchor)}, 역할 ${JSON.stringify(later)}, 채팅 위 ${aboveChat}`]),
    result("RS4", "결과는 승리 1.3초 뒤 역할을 8초 공개하며 시간 막대만 표시한다",
      duration === RESULT_WINNER_MS + RESULT_ROLES_MS && roles?.gaugeVisible === true && roles.visibleSeconds === false && beforeLobby
        ? [] : [`서버 ${duration}ms, 막대 ${roles?.gaugeVisible}, 초 표시 ${roles?.visibleSeconds}, 로비 직전 역할 ${beforeLobby}`]),
    result("RS5", "직업 아이콘과 준비 체크, 상단 승리 문구가 없다", removed ? [] : ["이름표 또는 상단에 이전 표시가 남음"]),
    result("RS7", "결과에 채팅은 있고 메인·옷장·다음 판 버튼은 없다", resultOnly ? [] : [`채팅 ${victory?.chat}/${roles?.chat}, 남은 버튼 ${[...victory?.forbidden ?? [], ...roles?.forbidden ?? []].join(", ")}`]),
    result("RS8", "결과 중 보낸 전체 채팅 한 줄이 보인다", chatEcho ? [] : ["채팅 수신 줄 없음"]),
  ];
}

// ---------- 18.1 결과 화면 기록 숨김 ----------

/**
 * 결과 화면 숨김 판정(18.1 P181-7, UI-SPEC E1·E2). 입력 m = { tabs, tabRows, bodies, chLines, domText, expanded, panelH }
 *  tabs `[data-result-tab]` 수 · tabRows `.mf-result__tabs` 수 · bodies `[data-result-body]` 수 · chLines `[data-ch="mafia"]`·`[data-ch="ghost"]` 줄 수 ·
 *  domText 결과 화면 글자 전체 · expanded 아래 패널의 data-expanded가 true인지 여부 · panelH 아래 패널 높이.
 * ctx = { sent }: 판 중에 보낸 마피아·유령 채팅 문장들 — 결과 화면 글자에 없어야 한다(결과 줄에는 포함 여부만 남기고 문장은 싣지 않는다).
 * RH1 탭 행·탭 단추 0 · RH2 기록 본문 0 · RH3 마피아·유령 줄 0 이고 보낸 문장이 DOM 에 없음 · RH4 확장 없음(data-expanded 여부)이고 패널 높이 = RESULT_PANEL_H ±1.
 * 측정값이 없으면 조용히 통과하지 않고 `측정값 없음(…)` 으로 실패한다. 반환: 항목별 { id, label, ok, detail }.
 */
export function resultHiddenChecks(m, { sent = [] } = {}) {
  const wantedHeight = m?.timed
    ? TIMED_CHAT_FOOTER + Math.min(discussionLogHeight(m.roomH), m.viewportH <= TIMED_CHAT_SHORT_VIEWPORT ? TIMED_CHAT_SHORT_LOG : DISCUSSION_LOG_H)
    : isNum(m?.roomH) ? gamePanelHeight(m.roomH, "talk") : RESULT_PANEL_H;
  const L = {
    RH1: "결과 화면에 탭 행·탭 단추가 없다",
    RH2: "결과 화면에 기록 본문이 없다",
    RH3: "결과 화면에 마피아·유령 대화 줄이 없고 보낸 문장도 없다",
    RH4: `결과 화면 아래 패널이 확장 없이 ${wantedHeight} 이다`,
  };
  const ids = ["RH1", "RH2", "RH3", "RH4"];
  if (m === null || typeof m !== "object") return ids.map((id) => noMeasure(id, L[id], "결과 화면 읽기 값"));
  const out = [];
  out.push(isNum(m.tabs) && isNum(m.tabRows) ? result("RH1", L.RH1, [...(m.tabs !== 0 ? [`탭 단추 ${m.tabs}개`] : []), ...(m.tabRows !== 0 ? [`탭 행 ${m.tabRows}개`] : [])]) : noMeasure("RH1", L.RH1, "탭 수"));
  out.push(isNum(m.bodies) ? result("RH2", L.RH2, m.bodies === 0 ? [] : [`기록 본문 ${m.bodies}개`]) : noMeasure("RH2", L.RH2, "본문 수"));
  if (!isNum(m.chLines) || typeof m.domText !== "string") out.push(noMeasure("RH3", L.RH3, "대화 줄 수·화면 글자"));
  else {
    const bad = [];
    if (m.chLines !== 0) bad.push(`마피아·유령 줄 ${m.chLines}개`);
    const leaked = sent.filter((x) => typeof x === "string" && x !== "" && m.domText.includes(x)).length;
    if (leaked > 0) bad.push(`보낸 문장 ${leaked}개가 화면 글자에 있음`);
    out.push(result("RH3", L.RH3, bad));
  }
  if (typeof m.expanded !== "boolean" || !isNum(m.panelH) || !isNum(wantedHeight) || (m.timed && !isNum(m.viewportH))) {
    out.push(noMeasure("RH4", L.RH4, "확장 상태·패널 높이"));
  }
  else {
    const bad = [];
    if (m.expanded) bad.push("패널 확장 속성이 켜져 있음");
    if (Math.abs(m.panelH - wantedHeight) > 1) bad.push(`패널 높이 ${Math.round(m.panelH * 10) / 10} (기대 ${wantedHeight} ±1)`);
    out.push(result("RH4", L.RH4, bad));
  }
  return out;
}

/** 결과 화면 숨김 읽기(한 번의 evaluate). `.mf-result` 가 없으면 null. resultHiddenChecks 입력 모양 */
export function readResultHidden(page) {
  return page.evaluate(() => {
    const root = document.querySelector(".mf-result");
    if (!root) return null;
    const panel = root.querySelector("[data-result-panel]");
    return {
      tabs: root.querySelectorAll("[data-result-tab]").length,
      tabRows: root.querySelectorAll(".mf-result__tabs").length,
      bodies: root.querySelectorAll("[data-result-body]").length,
      chLines: root.querySelectorAll('[data-ch="mafia"], [data-ch="ghost"]').length,
      domText: root.textContent ?? "",
      expanded: panel ? panel.getAttribute("data-expanded") === "true" : null,
      panelH: panel ? panel.getBoundingClientRect().height : Number.NaN,
      roomH: root.getBoundingClientRect().height,
      timed: root.matches('[data-result-stage="winner"], [data-result-stage="roles"]'),
      viewportH: window.innerHeight,
    };
  });
}
