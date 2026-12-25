// 11페이즈 결과 화면 E2E 판정·읽기 (11-05, 결정 D-1·D-11·D-25, UI-SPEC A-1·A-5).
// 흐름 본문(resultFlow)은 flows.mjs 에 있고, 이 파일은 순수 검사 함수와 페이지 읽기 도우미만 둔다(flows.mjs 가 이미 3천 줄이다).
import { DISCUSSION_LOG_H } from "./lib.mjs";

/** 결과 화면이 더한 DOM 표식·훅 이름. test/unit/e2eContract.test.ts 가 각각이 git 추적 src/ 파일에 실제로 있는지 확인한다(이름 오타 방지). */
export const RESULT_MARKERS = Object.freeze([
  "data-result-stage", // 결과 단계
  "data-result-panel", // 아래 채팅 패널
  "data-result-summary-step", // 하단 승리·역할 카드
  "__mfResult", // 결과 연출 테스트 훅
  "data-recall", // 사건의 전말 장면 카드 (결정 0132)
  "data-ready-pill", // 역할 목록 아래 한 판 더 버튼
  "data-ready", // 누른 상태 data-ready="true|false" (11-12)
  "data-ready-count", // 누른 사람 수 data-ready-count="n/m" (11-12)
  "data-again", // 한 판 더를 누른 사람의 역할 줄
  "data-result-log", // 사건 기록 버튼
  "data-result-home", // 대기실로(방장) / 나가기
  "data-case-log", // 사건 기록 시트
  "data-case-day", // 라운드별 접힌 표
  "data-bench-view", // 쉬는 사람 전용 화면 (11-12)
]);

/** 결과 카드의 승리 문구 (src/game/verdict.ts RESULT_TEXT.title 의 사본) */
export const RESULT_WIN_TITLE = Object.freeze({ citizenWin: "시민 승리", mafiaWin: "마피아 승리" });

/** 결과 화면 아래 패널 = 공용 기록 + 입력줄 몫 64. 낮은 방(640 이하)은 결과 목록에 자리를 주려고 기록을 88 로 줄인다(result.css). */
export const RESULT_PANEL_H = DISCUSSION_LOG_H + 64;
export const RESULT_SHORT_PANEL_H = 88 + 64;
export const RESULT_SHORT_ROOM_H = 640;
/** 역할 목록과 함께 뜨는 도구 줄(사건 기록·대기실로·옷장)의 몫. 승리 카드 때는 도구 줄이 없다. */
export const RESULT_TOOLS_H = 66;
/** 다시 하기 알약은 도구 줄 오른쪽에 있다. 입력줄 밖의 폭은 보내기 44 + 간격 6 + 바깥 여백과 안쪽 여백 양쪽 17씩이다. */
export const READY_PILL = Object.freeze({ w: 96, h: 44, inputExtra: 84 });

const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const result = (id, label, bad) => ({ id, label, ok: bad.length === 0, detail: bad.length === 0 ? "" : bad.join("; ") });
const noMeasure = (id, label, what) => result(id, label, [`측정값 없음(${what})`]);

/** 장면(최대 셋) → 승패 → 역할 공개까지 넉넉히 기다리는 시간 */
const RESULT_READ_TIMEOUT = 20_000;

/** 종료 전에 켜 둔다: 지나간 사건의 전말 장면을 차례대로 모은다. readRecall 로 읽는다. */
export function watchRecall(page) {
  return page.evaluate(() => {
    const seen = [];
    window.__mfRecallSeen = seen;
    const read = () => {
      const card = document.querySelector("[data-recall]");
      const title = card ? `${card.getAttribute("data-recall")}|${card.querySelector("h1")?.textContent ?? ""}` : null;
      if (title !== null && seen.at(-1)?.title !== title) seen.push({ title, summary: document.querySelector("[data-result-summary]") !== null });
    };
    new MutationObserver(read).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
}
export const readRecall = (page) => page.evaluate(() => window.__mfRecallSeen ?? []);

/** 결과 카드(step "winner" 승패, "roles" 역할 목록)가 열리기를 기다려 카드와 하단 조작을 한 번에 읽는다. */
export async function readResultCard(page, step) {
  const selector = `[data-result-summary-step="${step}"]`;
  await page.locator(selector).waitFor({ state: "visible", timeout: RESULT_READ_TIMEOUT });
  if (step === "roles") await page.locator("[data-result-home]").waitFor({ state: "visible", timeout: 3000 });
  return page.locator(selector).evaluate((summary) => {
    const root = summary.closest(".mf-result");
    const bounds = summary.getBoundingClientRect();
    const pill = summary.querySelector("[data-ready-pill]")?.getBoundingClientRect();
    const clean = (value) => value?.replace(/\s+/g, " ").trim() ?? "";
    return {
      title: clean(summary.querySelector("h1")?.textContent),
      box: { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom },
      viewportW: window.innerWidth,
      panelTop: root.querySelector("[data-result-panel]")?.getBoundingClientRect().top ?? null,
      roles: [...summary.querySelectorAll("[data-result-role-row]")].map((row) => ({ seat: row.getAttribute("data-result-role-row"), text: clean(row.textContent) })),
      chat: root.querySelectorAll("[data-chat-input]").length,
      again: pill ? { width: pill.width, height: pill.height } : null,
      log: root.querySelectorAll("[data-result-log]").length,
      home: root.querySelector("[data-result-home]")?.getAttribute("data-result-home") ?? null,
      timers: root.querySelectorAll('[role="timer"]').length,
    };
  });
}

/**
 * 결과 카드 판정(결정 0132). recall 은 readRecall, stayed 는 읽는 동안 결과가 그대로 있었는가, endsAt 은 서버 마감(없어야 한다).
 */
export function resultCardChecks({ winner, seats, recall, victory, roles, endsAt, stayed, chatEcho } = {}) {
  const outcome = RESULT_WIN_TITLE[winner];
  const roleNames = { citizen: "시민", mafia: "마피아", police: "경찰", doctor: "의사" };
  const rowsMatch = Array.isArray(seats) && seats.length > 0 && roles?.roles?.length === seats.length && seats.every(({ seat, nickname, job }) =>
    nickname && Object.hasOwn(roleNames, job) && roles.roles.some((row) =>
      row.seat === String(seat) && row.text.includes(nickname) && row.text.includes(roleNames[job])));
  const inside = [victory, roles].every((frame) => isNum(frame?.panelTop) && frame.box?.top >= -1 && frame.box.bottom <= frame.panelTop + 1 &&
    frame.box.left >= -1 && frame.box.right <= frame.viewportW + 1);
  const scenes = Array.isArray(recall) ? recall : [];
  const actions = roles?.again?.height >= 44 && roles.log === 1 && roles.home === "lobby" && victory?.again === null;
  return [
    result("RS0", "승패보다 먼저 결정적 장면이 1~3개 지나간다", scenes.length >= 1 && scenes.length <= 3 && scenes.every((x) => x.summary === false && !x.title.endsWith("|")) ? [] : [`장면 ${JSON.stringify(scenes)}`]),
    result("RS1", "승리 카드가 역할 목록보다 먼저 나타난다", outcome && victory?.title === outcome && victory.roles?.length === 0 ? [] : [`승리 문구 '${victory?.title ?? ""}', 먼저 나온 역할 ${victory?.roles?.length ?? "없음"}`]),
    result("RS2", "같은 승리 진영 아래 실제 참가자 전원의 이름과 역할이 보인다", outcome && roles?.title === outcome && rowsMatch ? [] : [`승리 문구 '${roles?.title ?? ""}', 역할 ${roles?.roles?.length ?? 0}개 / 참가자 ${seats?.length ?? 0}명 또는 역할 불일치`]),
    result("RS3", "결과 카드가 화면 안에 있고 채팅을 가리지 않는다", inside ? [] : [`승리 ${JSON.stringify(victory?.box)}, 역할 ${JSON.stringify(roles?.box)}, 채팅 위 ${roles?.panelTop}`]),
    result("RS4", "마감이 없어 읽는 동안 결과가 사라지지 않는다", endsAt === null && stayed === true && roles?.timers === 0 ? [] : [`서버 마감 ${endsAt}, 유지 ${stayed}, 시간 표시 ${roles?.timers}`]),
    result("RS7", "역할 목록과 함께 한 판 더·사건 기록·대기실로가 열린다", actions && victory?.chat === 1 && roles.chat === 1 ? [] : [`한 판 더 ${JSON.stringify(roles?.again)}, 기록 ${roles?.log}, 나가기 ${roles?.home}, 채팅 ${victory?.chat}/${roles?.chat}`]),
    result("RS8", "결과 중 보낸 전체 채팅 한 줄이 보인다", chatEcho ? [] : ["채팅 수신 줄 없음"]),
  ];
}

// ---------- 18.1 결과 화면 기록 숨김 ----------

/**
 * 결과 화면 숨김 판정(18.1 P181-7, UI-SPEC E1·E2). 입력 m = { tabs, tabRows, bodies, chLines, domText, expanded, panelH, tools, roomH }
 *  tabs `[data-result-tab]` 수 · tabRows `.mf-result__tabs` 수 · bodies `[data-result-body]` 수 · chLines `[data-ch="mafia"]`·`[data-ch="ghost"]` 줄 수 ·
 *  domText 결과 화면 글자 전체 · expanded 아래 패널의 data-expanded가 true인지 여부 · panelH 아래 패널 높이.
 * ctx = { sent }: 판 중에 보낸 마피아·유령 채팅 문장들 — 결과 화면 글자에 없어야 한다(결과 줄에는 포함 여부만 남기고 문장은 싣지 않는다).
 * RH1 탭 행·탭 단추 0 · RH2 기록 본문 0 · RH3 마피아·유령 줄 0 이고 보낸 문장이 DOM 에 없음 · RH4 확장 없음(data-expanded 여부)이고 패널 높이 = RESULT_PANEL_H(roomH 640 이하는 RESULT_SHORT_PANEL_H, 도구 줄이 있으면 + RESULT_TOOLS_H) ±1.
 * 측정값이 없으면 조용히 통과하지 않고 `측정값 없음(…)` 으로 실패한다. 반환: 항목별 { id, label, ok, detail }.
 */
export function resultHiddenChecks(m, { sent = [] } = {}) {
  const wantedHeight = (m?.roomH <= RESULT_SHORT_ROOM_H ? RESULT_SHORT_PANEL_H : RESULT_PANEL_H) + (m?.tools === true ? RESULT_TOOLS_H : 0);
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
  if (typeof m.expanded !== "boolean" || !isNum(m.panelH) || !isNum(m.roomH)) {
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
      tools: root.querySelector("[data-result-home]") !== null,
      roomH: root.getBoundingClientRect().height,
      panelH: panel ? panel.getBoundingClientRect().height : Number.NaN,
    };
  });
}
