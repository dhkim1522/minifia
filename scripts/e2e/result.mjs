// 11페이즈 결과 화면 E2E 판정·읽기 (11-05, 결정 D-1·D-11·D-25, UI-SPEC A-1·A-5).
// 흐름 본문(resultFlow)은 flows.mjs 에 있고, 이 파일은 순수 검사 함수와 페이지 읽기 도우미만 둔다(flows.mjs 가 이미 3천 줄이다).
// 18.1(P181-7): 결과 화면 탭은 그리지 않는다 — 탭 판정은 숨김 판정(resultHiddenChecks)으로 바뀌었다.
// 18.1-16(결정 0083-7): 시상식이 없다 — 시상 판정·읽기·기하 상수는 지웠고 단계 판정(RS10)이 "연출이 끝난 뒤 제목이 승패로 남고 시상 표식이 0" 을 잰다.
// 판정 문턱은 여기에만 있고 흐름은 낮추지 않는다. 직업 의상 대응표는 src/world/jobOutfit.ts 의 JOB_OUTFIT 과 같아야 하고 test/unit/e2eContract.test.ts 가 대조한다.
import { DISCUSSION_LOG_H, GAME_PANEL_EXTRA, discussionLogHeight, gamePanelHeight } from "./lib.mjs";

/** 결과 화면이 더한 DOM 표식·훅 이름. test/unit/e2eContract.test.ts 가 각각이 git 추적 src/ 파일에 실제로 있는지 확인한다(이름 오타 방지). */
export const RESULT_MARKERS = Object.freeze([
  "data-result-stage", // 루트 data-result-stage="{gather|flip|light|announce|final}"
  "data-result-panel", // 아래 채팅 패널
  "data-result-announce", // 중앙 승리 알림(4600~5200)
  "__mfResult", // 테스트 훅 window.__mfResult = { stage, chips, dimmed, costumes, tab }
  "data-result-tab", // 탭 버튼 data-result-tab="{all|mafia|ghost|whisper|log}" (11-07)
  "data-result-dot", // 처음 나타난 마피아·유령·귓속말 탭의 점 표식 (11-07)
  "data-result-divider", // 탭 안 `{n}밤`·`{n}일차` 구분선 (11-07)
  "data-ready-pill", // 공용 도구 줄 오른쪽 다시 하기 알약
  "data-ready", // 손님 알약 data-ready="true|false" (11-12)
  "data-ready-count", // 방장 알약 data-ready-count="n/m" (11-12)
  "data-bench-view", // 쉬는 사람 전용 화면 (11-12)
]);

/** 결과 탭 id, 표시 순서 (src/game/resultText.ts RESULT_TABS 의 사본) */
export const RESULT_TAB_IDS = Object.freeze(["all", "mafia", "ghost", "whisper", "log"]);

/** 직업 → 3D 의상 id (src/world/jobOutfit.ts JOB_OUTFIT 의 사본). 결과 화면에서 산 사람만 입는다 */
export const RESULT_JOB_OUTFIT = Object.freeze({ mafia: "mafia", police: "police", doctor: "doctor", citizen: "coat" });

/** 헤더 승리 한 줄 (src/game/verdict.ts RESULT_TEXT.title 의 사본) */
export const RESULT_WIN_TITLE = Object.freeze({ citizenWin: "시민 승리", mafiaWin: "마피아 승리" });

/** 결과 화면 아래 패널은 공용 기록, 도구 줄과 입력줄을 쓴다. */
export const RESULT_PANEL_H = DISCUSSION_LOG_H + GAME_PANEL_EXTRA.talk;
/** 이 높이(px) 미만의 폰은 방 틀 높이 575 미만의 짧은 폰(360×560 probe) — 14-08 UI#14 알려진 한계 적용 대상 */
export const SHORT_PHONE_H = 575;

/** 다시 하기 알약은 도구 줄 오른쪽에 있다. 입력줄 밖의 폭은 보내기 44 + 간격 6 + 바깥 여백과 안쪽 여백 양쪽 17씩이다. */
export const READY_PILL = Object.freeze({ w: 96, h: 44, inputExtra: 84 });

const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const result = (id, label, bad) => ({ id, label, ok: bad.length === 0, detail: bad.length === 0 ? "" : bad.join("; ") });
const noMeasure = (id, label, what) => result(id, label, [`측정값 없음(${what})`]);
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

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
      title: clean(summary.querySelector("h2")?.textContent),
      anchor: { left: bounds.left, width: bounds.width, bottom: bounds.bottom },
      panelTop: panel?.getBoundingClientRect().top ?? null,
      roles: rows.map((row) => ({ seat: row.getAttribute("data-result-role-row"), text: clean(row.textContent) })),
      gaugeVisible: !!gauge && gauge.width > 0 && gauge.height > 0,
      visibleSeconds: [...summary.children].some((child) => child.tagName !== "OL" && /\d+초/.test(child.innerText)),
      chat: root.querySelectorAll("[data-chat-input]").length,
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
  return [
    result("RS1", "승리 카드가 역할 공개보다 먼저 나타난다", outcome && victory?.title === outcome && victory.roles?.length === 0 ? [] : [`승리 문구 '${victory?.title ?? ""}', 먼저 나온 역할 ${victory?.roles?.length ?? "없음"}`]),
    result("RS2", "같은 승리 진영 아래 실제 참가자 전원의 이름과 역할이 보인다", outcome && roles?.title === outcome && rowsMatch ? [] : [`승리 문구 '${roles?.title ?? ""}', 역할 ${roles?.roles?.length ?? 0}개 / 참가자 ${seats?.length ?? 0}명 또는 역할 불일치`]),
    result("RS3", "두 결과 카드의 위치와 폭이 같고 채팅을 가리지 않는다", aligned && aboveChat ? [] : [`승리 ${JSON.stringify(anchor)}, 역할 ${JSON.stringify(later)}, 채팅 위 ${aboveChat}`]),
    result("RS4", "결과는 승리 1.3초 뒤 역할을 8초 공개하며 시간 막대만 표시한다",
      duration === RESULT_WINNER_MS + RESULT_ROLES_MS && roles?.gaugeVisible === true && roles.visibleSeconds === false && beforeLobby
        ? [] : [`서버 ${duration}ms, 막대 ${roles?.gaugeVisible}, 초 표시 ${roles?.visibleSeconds}, 로비 직전 역할 ${beforeLobby}`]),
    result("RS7", "결과에 채팅은 있고 메인·옷장·다음 판 버튼은 없다", resultOnly ? [] : [`채팅 ${victory?.chat}/${roles?.chat}, 남은 버튼 ${[...victory?.forbidden ?? [], ...roles?.forbidden ?? []].join(", ")}`]),
    result("RS8", "결과 중 보낸 전체 채팅 한 줄이 보인다", chatEcho ? [] : ["채팅 수신 줄 없음"]),
  ];
}

/**
 * RS1~RS8 결과 화면 최종 상태 판정. 입력 { winner, header, chips, seats, dimmed, loserSeats, costumes, jobBySeat, panel, panelWant, stageBottom, roomH, hasLegacy, chatEcho }:
 *  winner 기대 승자 · header 헤더 글자 · chips [data-role-chip] 개수 · seats 참가자 수 · dimmed 런타임이 어둡게 한 좌석(window.__mfResult.dimmed) · loserSeats 진 팀 좌석(서버 view 기준)
 *  costumes 런타임이 입힌 의상 표(좌석 → 의상) · jobBySeat 서버 view.result.seats 의 직업 표(좌석 → 직업) · deadSeats 판이 끝났을 때 탈락한 좌석 · ghosts 유령 훅 사본({ seats, ready }) · panel 아래 패널 높이 · panelWant 기대 높이(없으면 RESULT_PANEL_H)
 *  stageBottom 스테이지 아래 끝(= 패널 위 끝, 방 위 끝 기준) · roomH 방 높이 · hasLegacy 옛 요소 이름 배열(없으면 빈 배열) · chatEcho 내가 보낸 한 줄이 기록 칸에 보였나
 * RS1 헤더 승리 한 줄 · RS2 칩 수 == 참가자 수 · RS3 어두운 좌석 == 진 팀 · RS4 산 좌석 의상 == 직업 의상 표, 탈락 좌석은 의상 없이 유령 그림(훅 seats) · RS5 패널 188/244 ±1 · RS6 스테이지 아래 끝 = 방 − 패널 ±1 · RS7 옛 요소 없음 · RS8 채팅 한 줄 전달.
 * RS10(18.1-16): hold = { title: 최종 상태에 닿았을 때 헤더 글자, later: 3초 뒤 헤더 글자, marks: 시상 표식(패·[넘기기]·진행 숫자) 수 }. title·later 가 둘 다 승리 한 줄 사본이고 marks 가 0 이어야 통과.
 * 측정값이 없으면 조용히 통과하지 않고 `측정값 없음(…)` 으로 실패한다. 반환: 항목별 { id, label, ok, detail } 배열.
 */
export function resultStageChecks(m) {
  const L = {
    RS1: "결과 화면: 헤더가 승리 한 줄",
    RS2: "결과 화면: 직업 칩 수 == 참가자 수",
    RS3: "결과 화면: 어두운 좌석 == 진 팀",
    RS4: "결과 화면: 산 사람은 직업 의상, 탈락자는 의상 없이 유령 그림(런타임이 그린 값)",
    RS5: "결과 화면: 아래 패널 높이 188 · 244",
    RS6: "결과 화면: 스테이지 아래 끝 == 방 높이 − 패널",
    RS7: "결과 화면: 옛 카드·배너·[처음으로]·방 닫힘 안내 없음",
    RS8: "결과 화면: 채팅 한 줄이 기록 칸에 보임",
    RS10: "결과 화면: 최종 상태 뒤 제목이 승패로 남고 3초 뒤에도 같으며 시상 표식 0",
  };
  const out = [];

  // RS1
  if (!Object.hasOwn(RESULT_WIN_TITLE, m?.winner)) out.push(noMeasure("RS1", L.RS1, "winner"));
  else if (typeof m.header !== "string") out.push(noMeasure("RS1", L.RS1, "header"));
  else out.push(result("RS1", L.RS1, m.header === RESULT_WIN_TITLE[m.winner] ? [] : [`헤더 "${m.header}" ≠ "${RESULT_WIN_TITLE[m.winner]}"`]));

  // RS2
  if (!isNum(m?.chips) || !isNum(m?.seats)) out.push(noMeasure("RS2", L.RS2, "chips·seats"));
  else out.push(result("RS2", L.RS2, m.chips === m.seats ? [] : [`칩 ${m.chips}개 ≠ 참가자 ${m.seats}명`]));

  // RS3
  if (!Array.isArray(m?.dimmed) || !Array.isArray(m?.loserSeats)) out.push(noMeasure("RS3", L.RS3, "dimmed·loserSeats"));
  else out.push(result("RS3", L.RS3, sameSet(m.dimmed, m.loserSeats) ? [] : [`어두운 좌석 [${[...m.dimmed].sort()}] ≠ 진 팀 [${[...m.loserSeats].sort()}]`]));

  // RS4 — 연출이 끝나도 산 사람의 직업 의상이 남고(재접속 경로와 같은 모습, 0083-7) 탈락자는 직업 의상 없이 유령 그림이다(0083-2)
  if (!m?.costumes || typeof m.costumes !== "object" || !m?.jobBySeat || typeof m.jobBySeat !== "object" || !Array.isArray(m?.deadSeats) || !m?.ghosts || !Array.isArray(m.ghosts.seats)) {
    out.push(noMeasure("RS4", L.RS4, "costumes·jobBySeat·deadSeats·ghosts"));
  } else {
    const bad = [];
    const dead = m.deadSeats.map(Number);
    for (const [seat, job] of Object.entries(m.jobBySeat)) {
      if (dead.includes(Number(seat))) {
        if (m.costumes[seat] !== undefined) bad.push(`탈락 자리 ${seat} 에 직업 의상 ${m.costumes[seat]} 가 있음`);
        if (!m.ghosts.seats.includes(Number(seat))) bad.push(`탈락 자리 ${seat} 가 유령 훅 seats 에 없음`);
        continue;
      }
      const want = Object.hasOwn(RESULT_JOB_OUTFIT, job) ? RESULT_JOB_OUTFIT[job] : undefined;
      if (want === undefined) bad.push(`자리 ${seat} 직업 "${job}" 를 모름`);
      else if (m.costumes[seat] !== want) bad.push(`자리 ${seat}(${job}) 의상 ${m.costumes[seat] ?? "없음"} ≠ ${want}`);
    }
    for (const seat of Object.keys(m.costumes)) if (!Object.hasOwn(m.jobBySeat, seat)) bad.push(`자리 ${seat} 는 참가자가 아닌데 의상이 있음`);
    for (const seat of m.ghosts.seats) if (!dead.includes(seat)) bad.push(`산 자리 ${seat} 가 유령 그림으로 그려짐`);
    if (dead.length > 0 && m.ghosts.ready !== true) bad.push("유령 그림을 불러오지 못함(ready 거짓)");
    out.push(result("RS4", L.RS4, bad));
  }

  // RS5
  const want = isNum(m?.panelWant) ? m.panelWant : isNum(m?.roomH) ? gamePanelHeight(m.roomH, "talk") : RESULT_PANEL_H;
  if (!isNum(m?.panel)) out.push(noMeasure("RS5", L.RS5, "panel"));
  else out.push(result("RS5", L.RS5, Math.abs(m.panel - want) <= 1 ? [] : [`패널 높이 ${m.panel} ≠ ${want} (±1)`]));

  // RS6
  if (!isNum(m?.stageBottom) || !isNum(m?.roomH) || !isNum(m?.panel)) out.push(noMeasure("RS6", L.RS6, "stageBottom·roomH·panel"));
  else {
    const expect = m.roomH - m.panel;
    out.push(result("RS6", L.RS6, Math.abs(m.stageBottom - expect) <= 1 ? [] : [`스테이지 아래 끝 ${m.stageBottom} ≠ 방 ${m.roomH} − 패널 ${m.panel} = ${expect} (±1)`]));
  }

  // RS7
  if (!Array.isArray(m?.hasLegacy)) out.push(noMeasure("RS7", L.RS7, "hasLegacy"));
  else out.push(result("RS7", L.RS7, m.hasLegacy.length === 0 ? [] : [`옛 요소가 남음: ${m.hasLegacy.join(", ")}`]));

  // RS8
  if (typeof m?.chatEcho !== "boolean") out.push(noMeasure("RS8", L.RS8, "chatEcho"));
  else out.push(result("RS8", L.RS8, m.chatEcho ? [] : ["내가 보낸 한 줄이 기록 칸에 나타나지 않음"]));

  // RS10
  const hold = m?.hold;
  if (!Object.hasOwn(RESULT_WIN_TITLE, m?.winner) || typeof hold?.title !== "string" || typeof hold?.later !== "string" || !isNum(hold?.marks)) out.push(noMeasure("RS10", L.RS10, "winner·hold.title·hold.later·hold.marks"));
  else {
    const want = RESULT_WIN_TITLE[m.winner];
    const bad = [];
    if (hold.title !== want) bad.push(`최종 상태 헤더 "${hold.title}" ≠ "${want}"`);
    if (hold.later !== want) bad.push(`3초 뒤 헤더 "${hold.later}" ≠ "${want}"`);
    if (hold.marks !== 0) bad.push(`시상 표식 ${hold.marks}개가 있음`);
    out.push(result("RS10", L.RS10, bad));
  }

  return out;
}

/**
 * RS9 건너뛰기(D-25): 4600 전에 무대를 한 번 탭하면 연출 단계가 light 로 점프하고 전원 칩이 뒤집힌다.
 * 입력 { before: { stage, chips }, after: { stage, chips }, seats }. before.stage 가 gather·flip 이어야 탭이 의미가 있다(아니면 측정값 없음 — 구간을 놓친 것).
 */
export function resultSkipChecks({ before, after, seats } = {}) {
  const label = "결과 화면: 무대 탭 한 번으로 4600 상태(light)로 건너뜀";
  if (typeof before?.stage !== "string" || typeof after?.stage !== "string" || !isNum(after?.chips) || !isNum(seats)) return result("RS9", label, ["측정값 없음(before·after·seats)"]);
  if (before.stage !== "gather" && before.stage !== "flip") return result("RS9", label, [`측정값 없음(탭 전 단계 ${before.stage} — 연출 구간을 놓침)`]);
  const bad = [];
  if (after.stage !== "light" && after.stage !== "announce" && after.stage !== "final") bad.push(`탭 뒤 단계 ${after.stage} (light 이후여야 함)`);
  if (after.chips !== seats) bad.push(`탭 뒤 칩 ${after.chips}개 ≠ 참가자 ${seats}명`);
  return result("RS9", label, bad);
}

/**
 * 결과 화면 한 번의 읽기(한 번의 evaluate). `.mf-result` 가 없으면 null.
 * { stage(루트 data-result-stage), header(h1 글자), chips([data-role-chip] 수), hook(window.__mfResult 사본 또는 null), marks(시상 표식 수), panel(패널 높이), panelTop(방 위 끝 기준 패널 위 끝), roomH, legacy(남은 옛 요소 이름 배열) }
 */
export function readResultStage(page) {
  return page.evaluate(() => {
    const root = document.querySelector(".mf-result");
    if (!root) return null;
    const world = root.classList.contains("mf-result--embedded")
      ? root.parentElement?.querySelector(":scope > [data-world-stage]")
      : root.querySelector("[data-world-stage]");
    const rr = root.getBoundingClientRect();
    const panel = root.querySelector("[data-result-panel]");
    const pr = panel ? panel.getBoundingClientRect() : null;
    const text = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
    const legacy = [];
    for (const sel of [".mf-result__grid", ".mf-result__banner", ".mf-result__card", ".mf-result__foot", ".mf-result__sm"]) if (root.querySelector(sel)) legacy.push(sel);
    if ([...root.querySelectorAll("button")].some((b) => text(b) === "처음으로")) legacy.push("[처음으로]");
    if (text(root).includes("30분")) legacy.push("방 닫힘 안내");
    const hook = window.__mfResult ? { stage: window.__mfResult.stage, chips: window.__mfResult.chips, dimmed: [...window.__mfResult.dimmed], costumes: { ...window.__mfResult.costumes } } : null;
    const ghosts = window.__mfGhosts ? { seats: [...window.__mfGhosts.seats], ready: window.__mfGhosts.ready } : null;
    // 시상 표식: 이름에 award 나 float-count 가 든 속성을 단 요소(칭호 패·패 자리·진행 숫자)와 떠 있는 [넘기기] — 0 이어야 한다(0083-7)
    const marks = [...root.querySelectorAll("*")].filter((el) => el.getAttributeNames().some((n) => /award|float-count/.test(n))).length + root.querySelectorAll('[data-float="skip"]').length;
    return {
      stage: root.getAttribute("data-result-stage") ?? "",
      header: text(root.querySelector("h1")),
      chips: world?.querySelectorAll("[data-role-chip]").length ?? 0,
      hook,
      ghosts,
      marks,
      panel: pr ? pr.height : Number.NaN,
      panelTop: pr ? pr.top - rr.top : Number.NaN,
      roomH: rr.height,
      legacy,
    };
  });
}

// ---------- 18.1 결과 화면 기록 숨김 ----------

/**
 * 결과 화면 숨김 판정(18.1 P181-7, UI-SPEC E1·E2). 입력 m = { tabs, tabRows, bodies, chLines, domText, expanded, panelH }
 *  tabs `[data-result-tab]` 수 · tabRows `.mf-result__tabs` 수 · bodies `[data-result-body]` 수 · chLines `[data-ch="mafia"]`·`[data-ch="ghost"]` 줄 수 ·
 *  domText 결과 화면 글자 전체 · expanded 아래 패널의 data-expanded 값(문자열) · panelH 아래 패널 높이.
 * ctx = { sent }: 판 중에 보낸 마피아·유령 채팅 문장들 — 결과 화면 글자에 없어야 한다(결과 줄에는 포함 여부만 남기고 문장은 싣지 않는다).
 * RH1 탭 행·탭 단추 0 · RH2 기록 본문 0 · RH3 마피아·유령 줄 0 이고 보낸 문장이 DOM 에 없음 · RH4 확장 없음(data-expanded "false")이고 패널 높이 = RESULT_PANEL_H ±1.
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
  if (typeof m.expanded !== "string" || !isNum(m.panelH) || !isNum(wantedHeight) || (m.timed && !isNum(m.viewportH))) {
    out.push(noMeasure("RH4", L.RH4, "확장 상태·패널 높이"));
  }
  else {
    const bad = [];
    if (m.expanded !== "false") bad.push(`data-expanded ${m.expanded} (기대 false)`);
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
      expanded: panel ? panel.getAttribute("data-expanded") : null,
      panelH: panel ? panel.getBoundingClientRect().height : Number.NaN,
      roomH: root.getBoundingClientRect().height,
      timed: root.querySelector("[data-result-summary]") !== null,
      viewportH: window.innerHeight,
    };
  });
}

// ---------- 11-12 다시 하기 ----------

const within = (a, b, tol) => isNum(a) && isNum(b) && Math.abs(a - b) <= tol;
const has = (x) => x !== undefined && x !== null;

/**
 * RM1~RM12 다시 하기(알약·확인 시트·쉬는 사람·의상·채팅·쉬었던 사람) 판정 (11-12, 결정 D-11~D-13·D-16·D-26, UI-SPEC D·G). 입력:
 *  dockWidth 공용 채팅 폭 · pillBox {width,height} 알약 · inputWidth 입력칸 폭 · pillAboveLog 기록 위의 도구 줄에 위치하는지 · guestPill {before,after} 각 {ready,pressed} 손님이 한 번 누르기 전후
 *  count {text,dim,disabled}·countWant {n,m,minPlayers} 방장 알약(준비 전) · countFull·countFullWant 준비를 마친 뒤 · toast 인원 부족 토스트 · minPlayers · roundUnchanged 토스트 뒤 판이 그대로
 *  sheet {title,buttons,faces,extraText} 쉬게 될 사람 확인 시트 · restingWant 쉬게 될 사람 수 · round {before,after,phases} 시작 뒤 참가자 페이지 · benchView 쉬는 페이지에 BenchView
 *  bench {timers,chatInputs,floats,text,buttons} 쉬는 페이지 · looks·looksWant 새 판의 look · chat {before,old} 이전 판 채팅 · sat {seats,want,chipsOnSat,chips,participants} 다음 결과
 *  afterLight {pillActive,marks} 승리 조명 뒤(시상 표식 수 포함) · early {disabled} 승리 조명 전.
 * RM1 도구 줄의 알약 96×44 ±1 · 입력칸 폭 − 84 ±2 · RM2 손님 토글 전후 반대 · RM3 방장 n/m · RM4 4명 미만 토스트 · RM5 쉬는 사람 시트 · RM6 시작 후 round + 1·assigning·BenchView ·
 * RM7 쉬는 페이지에 타이머·채팅 입력·떠 있는 버튼 없음 · RM8 의상 유지 · RM9 이전 판 채팅 0줄 · RM10 쉬었던 사람 sat·칩 없음 · RM11 승리 조명 뒤 알약 활성·시상 표식 0 · RM12 조명 전 비활성.
 * 측정값이 없으면 조용히 통과하지 않고 `측정값 없음(…)` 으로 실패한다.
 */
export function rematchChecks(m) {
  const L = {
    RM1: `다시 하기: 채팅 위 도구 줄에 알약 96×44, 입력칸 폭 = 채팅 폭 − ${READY_PILL.inputExtra}`,
    RM2: "다시 하기: 손님 알약 토글 전후로 data-ready·aria-pressed 가 반대",
    RM3: "다시 하기: 방장 알약 'n/m' 이 준비 상태와 같고 n < 최소면 흐림",
    RM4: "다시 하기: 인원 부족 탭 → 토스트 '{최소}명부터 시작해요' 뿐(판은 그대로)",
    RM5: "다시 하기: 쉬게 될 사람 시트(얼굴 수·'이번 판은 쉬어요'·[시작][취소])",
    RM6: "다시 하기: 시작 뒤 round + 1·assigning, 쉬는 사람은 BenchView",
    RM7: "다시 하기: 쉬는 사람 화면에 타이머·채팅 입력·떠 있는 버튼 없음",
    RM8: "다시 하기: 고른 의상이 새 판에도 유지",
    RM9: "다시 하기: 새 판 기록 칸에 이전 판 채팅 0줄",
    RM10: "다시 하기: 쉬었던 사람은 결과에 sat 이고 직업 칩이 없음",
    RM11: "다시 하기: 승리 조명 뒤 알약 활성, 시상 표식(패·[넘기기]·진행 숫자) 없음",
    RM12: "다시 하기: 승리 조명 전 알약 비활성",
  };
  const out = [];
  const add = (id, bad) => out.push(result(id, L[id], bad));
  const miss = (id, what) => out.push(noMeasure(id, L[id], what));

  // RM1
  if (!isNum(m?.dockWidth) || !isNum(m?.pillBox?.width) || !isNum(m?.pillBox?.height) || !isNum(m?.inputWidth) || typeof m?.pillAboveLog !== "boolean") miss("RM1", "dockWidth·pillBox·inputWidth·pillAboveLog");
  else {
    const bad = [];
    if (!within(m.pillBox.width, READY_PILL.w, 1) || !within(m.pillBox.height, READY_PILL.h, 1)) bad.push(`알약 ${m.pillBox.width}x${m.pillBox.height} ≠ ${READY_PILL.w}x${READY_PILL.h}`);
    if (!m.pillAboveLog) bad.push("알약이 채팅 기록 위 도구 줄에 없음");
    const want = m.dockWidth - READY_PILL.inputExtra;
    if (!within(m.inputWidth, want, 2)) bad.push(`입력칸 폭 ${m.inputWidth} ≠ ${want}`);
    add("RM1", bad);
  }

  // RM2
  const gb = m?.guestPill?.before;
  const ga = m?.guestPill?.after;
  if (!has(gb?.ready) || !has(gb?.pressed) || !has(ga?.ready) || !has(ga?.pressed)) miss("RM2", "guestPill.before·after");
  else {
    const bad = [];
    if (gb.ready === ga.ready) bad.push(`data-ready 가 안 바뀜(${gb.ready})`);
    if (gb.pressed === ga.pressed) bad.push(`aria-pressed 가 안 바뀜(${gb.pressed})`);
    if (gb.ready !== gb.pressed || ga.ready !== ga.pressed) bad.push(`data-ready 와 aria-pressed 가 다름(전 ${gb.ready}/${gb.pressed} 후 ${ga.ready}/${ga.pressed})`);
    add("RM2", bad);
  }

  // RM3
  const countBad = (c, w, name) => {
    const bad = [];
    if (!/^\d+\/\d+$/.test(c.text ?? "")) bad.push(`${name} 꼴이 n/m 이 아님(${c.text})`);
    else if (c.text !== `${w.n}/${w.m}`) bad.push(`${name} ${c.text} ≠ ${w.n}/${w.m}`);
    const dim = w.n < w.minPlayers;
    if (c.dim !== dim) bad.push(`${name} 흐림 ${c.dim} ≠ ${dim}(n ${w.n} / 최소 ${w.minPlayers})`);
    if (c.disabled !== dim) bad.push(`${name} aria-disabled ${c.disabled} ≠ ${dim}`);
    return bad;
  };
  if (!has(m?.count?.text) || !has(m?.countWant?.n) || !has(m?.countFull?.text) || !has(m?.countFullWant?.n)) miss("RM3", "count·countWant·countFull·countFullWant");
  else add("RM3", [...countBad(m.count, m.countWant, "준비 전"), ...countBad(m.countFull, m.countFullWant, "준비 후")]);

  // RM4
  if (!has(m?.toast) || !isNum(m?.minPlayers) || !has(m?.roundUnchanged)) miss("RM4", "toast·minPlayers·roundUnchanged");
  else {
    const bad = [];
    if (m.toast !== `${m.minPlayers}명부터 시작해요`) bad.push(`토스트 '${m.toast}'`);
    if (m.roundUnchanged !== true) bad.push("토스트 뒤 판이 바뀜");
    add("RM4", bad);
  }

  // RM5
  if (!m?.sheet || !isNum(m?.restingWant)) miss("RM5", "sheet·restingWant");
  else {
    const bad = [];
    if (m.sheet.title !== "이번 판은 쉬어요") bad.push(`한 줄 '${m.sheet.title}'`);
    if (JSON.stringify(m.sheet.buttons) !== JSON.stringify(["시작", "취소"])) bad.push(`버튼 ${JSON.stringify(m.sheet.buttons)}`);
    if (m.sheet.faces !== m.restingWant) bad.push(`얼굴 ${m.sheet.faces}개 ≠ 쉬는 사람 ${m.restingWant}명`);
    if ((m.sheet.extraText ?? "x") !== "") bad.push(`그 밖의 보이는 글 '${m.sheet.extraText}'`);
    add("RM5", bad);
  }

  // RM6
  if (!isNum(m?.round?.before) || !isNum(m?.round?.after) || !Array.isArray(m?.round?.phases) || !has(m?.benchView)) miss("RM6", "round·benchView");
  else {
    const bad = [];
    if (m.round.after !== m.round.before + 1) bad.push(`round ${m.round.before} → ${m.round.after}`);
    if (m.round.phases.length === 0 || !m.round.phases.every((p) => p === "assigning" || p === "roleReveal")) bad.push(`참가자 단계 [${m.round.phases}]`);
    if (m.benchView !== true) bad.push("쉬는 페이지에 BenchView 없음");
    add("RM6", bad);
  }

  // RM7
  const b = m?.bench;
  if (!b || !isNum(b.timers) || !isNum(b.chatInputs) || !isNum(b.floats) || !Array.isArray(b.buttons)) miss("RM7", "bench");
  else {
    const bad = [];
    if (b.timers !== 0) bad.push(`타이머 ${b.timers}개`);
    if (b.chatInputs !== 0) bad.push(`채팅 입력 ${b.chatInputs}개`);
    if (b.floats !== 0) bad.push(`떠 있는 버튼 ${b.floats}개`);
    if (b.text !== "이번 판은 쉬어요") bad.push(`한 줄 '${b.text}'`);
    if (JSON.stringify(b.buttons) !== JSON.stringify(["나가기"])) bad.push(`버튼 ${JSON.stringify(b.buttons)}`);
    add("RM7", bad);
  }

  // RM8
  if (!m?.looks || !m?.looksWant) miss("RM8", "looks·looksWant");
  else {
    const seats = Object.keys(m.looksWant);
    const bad = [];
    if (seats.length === 0) bad.push("기대 look 이 비어 있음");
    for (const seat of seats) if (m.looks[seat] !== m.looksWant[seat]) bad.push(`좌석 ${seat}: ${m.looks[seat]} ≠ ${m.looksWant[seat]}`);
    add("RM8", bad);
  }

  // RM9
  if (!isNum(m?.chat?.before) || !isNum(m?.chat?.old)) miss("RM9", "chat");
  else {
    const bad = [];
    if (m.chat.before < 1) bad.push("이전 판에 보낸 줄이 없어 검사가 비어 있음");
    if (m.chat.old !== 0) bad.push(`이전 판 줄 ${m.chat.old}줄이 남음`);
    add("RM9", bad);
  }

  // RM10
  const sat = m?.sat;
  if (!sat || !Array.isArray(sat.seats) || !Array.isArray(sat.want) || !isNum(sat.chipsOnSat) || !isNum(sat.chips) || !isNum(sat.participants)) miss("RM10", "sat");
  else {
    const bad = [];
    if (sat.want.length === 0) bad.push("쉬었던 사람 기대가 비어 있음");
    if (!sameSet(sat.seats, sat.want)) bad.push(`sat [${sat.seats}] ≠ [${sat.want}]`);
    if (sat.chipsOnSat !== 0) bad.push(`sat 에 직업 칩 ${sat.chipsOnSat}개`);
    if (sat.chips !== sat.participants) bad.push(`칩 ${sat.chips}개 ≠ 참가자 ${sat.participants}명`);
    add("RM10", bad);
  }

  // RM11
  const c = m?.afterLight;
  if (!c || !has(c.pillActive) || !isNum(c.marks)) miss("RM11", "afterLight");
  else {
    const bad = [];
    if (c.pillActive !== true) bad.push("승리 조명 뒤 알약이 비활성");
    if (c.marks !== 0) bad.push(`시상 표식 ${c.marks}개가 있음`);
    add("RM11", bad);
  }

  // RM12
  if (!has(m?.early?.disabled)) miss("RM12", "early");
  else add("RM12", m.early.disabled === true ? [] : ["승리 조명 전인데 알약이 활성"]);

  return out;
}

/**
 * 결과 화면 알약 한 장: 알약·입력칸 사각형과 알약 상태, 시상 표식 수(marks). 알약이 없으면 pill 은 null. 결과 화면이 아니면 null.
 * (rect 는 뷰포트 좌표다 — 겹침 판정은 같은 좌표계끼리만 본다)
 */
export function readRematchState(page) {
  return page.evaluate(() => {
    const root = document.querySelector(".mf-result");
    if (!root) return null;
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const text = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
    const pillEl = root.querySelector("[data-ready-pill]");
    const dock = root.querySelector("[data-room-chat]");
    const log = dock?.querySelector("[data-chat-log]");
    const input = dock?.querySelector("[data-chat-input]");
    const pill = rect(pillEl);
    const pillAboveLog = pill !== null && log != null && dock != null
      && dock.contains(pillEl?.closest(".mf-room-chat__advance"))
      && pill.bottom <= log.getBoundingClientRect().top + 1;
    const toast = root.querySelector(".mv-toast.is-on");
    const hook = window.__mfResult ?? null;
    return {
      pill,
      pillAboveLog,
      dockWidth: dock?.getBoundingClientRect().width ?? Number.NaN,
      text: text(pillEl),
      ready: pillEl?.getAttribute("data-ready") ?? null,
      pressed: pillEl?.getAttribute("aria-pressed") ?? null,
      count: pillEl?.getAttribute("data-ready-count") ?? null,
      dim: pillEl?.getAttribute("data-dim") === "true",
      disabled: pillEl?.getAttribute("aria-disabled") === "true",
      inactive: pillEl?.getAttribute("data-inactive") === "true",
      label: pillEl?.getAttribute("aria-label") ?? null,
      inputWidth: input ? input.getBoundingClientRect().width : Number.NaN,
      marks: [...root.querySelectorAll("*")].filter((el) => el.getAttributeNames().some((n) => /award|float-count/.test(n))).length + root.querySelectorAll('[data-float="skip"]').length,
      dress: rect(root.querySelector('[data-float="dress"]')),
      toast: toast ? text(toast) : "",
      chips: root.ownerDocument.querySelectorAll("[data-role-chip]").length,
      stage: hook ? hook.stage : null,
      sat: hook && Array.isArray(hook.sat) ? [...hook.sat] : [],
    };
  });
}

/** 확인 시트(쉬게 될 사람)의 보이는 모양: 열려 있는 dialog 의 얼굴 수·한 줄·버튼·그 밖의 글. 열려 있지 않으면 null */
export function readRestSheet(page) {
  return page.evaluate(() => {
    const dlg = document.querySelector("dialog[open]");
    if (!dlg || !dlg.querySelector("[data-rest-faces]")) return null;
    const text = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
    const title = text(dlg.querySelector("h2"));
    const buttons = [...dlg.querySelectorAll("button")].map((b) => text(b)).filter(Boolean);
    const rest = text(dlg).replace(title, "");
    const extraText = buttons.reduce((t, b) => t.replace(b, ""), rest).replace(/\s+/g, "");
    return { title, buttons, faces: dlg.querySelectorAll("[data-rest-face]").length, extraText };
  });
}

/** 쉬는 사람 화면: 타이머·채팅 입력·떠 있는 버튼 수, 보이는 글 한 줄, 버튼 이름들. BenchView 가 아니면 null */
export function readBenchView(page) {
  return page.evaluate(() => {
    const root = document.querySelector("[data-bench-view]");
    if (!root) return null;
    const text = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
    return {
      // 14페이즈: 남은 시간은 자막 띠([data-host-time])가 맡는다 — 쉬는 사람 화면에 시간 표시가 없어야 한다는 기대는 그대로다
      timers: document.querySelectorAll(".mf-timer, [data-timer], [data-host-time]").length,
      chatInputs: document.querySelectorAll("[data-chat-input]").length,
      floats: document.querySelectorAll("[data-float], [data-float-stack]").length,
      text: text(root.querySelector(".mf-bench__text")),
      buttons: [...root.querySelectorAll(".mf-bench__panel button")].map((b) => text(b)).filter(Boolean),
    };
  });
}
