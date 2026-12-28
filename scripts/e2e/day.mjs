// 새 낮 흐름의 비밀과 유언 E2E(결정 0130): vote-secret(동시 지목·생사 투표가 공개 전에는 수만 보인다)·will-flow(지목당한 사람은 유언 대신 말로 변론하고, 처형된 사람의 유언은 공개되지 않는다)·will-flow-sizes(유언 시트의 화면별 기하와 키보드).
// 판정 문턱은 이 파일의 순수 함수(secretChecks·defenseChatChecks·willSheetChecks)에만 있고 day.test.mjs 가 단위 시험한다. 흐름 본문은 얇게 읽고 부른다.
// helpers: { recorder, attempt, openGame, closeGame, allAt, untilGame, gameGH, GAME_HOST_NICK }.
import { chooseVerdict, installFakeViewport, keyboardMovesInOneDirection, openTableDockPane, readGame, sampleKeyboardMotion, settle, skipTo, sleep, tapTurnPick } from "./browser.mjs";
import { OVERLAP_EPS, TAP_MIN, rectInside } from "./lib.mjs";

const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const result = (id, label, bad) => ({ id, label, ok: bad.length === 0, detail: bad.length === 0 ? "" : bad.join("; ") });
const noMeasure = (id, label, what) => result(id, label, [`측정값 없음(${what})`]);
const fmt = (n) => Math.round(n * 10) / 10;
const rectOk = (r) => r && [r.left, r.top, r.right, r.bottom, r.width, r.height].every(isNum);
const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > OVERLAP_EPS && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > OVERLAP_EPS;

// ---- 순수 판정 ----

/** 공개 전에 day 에 있으면 안 되는 값(결정 0130-2·4: 고르고 던지는 동안은 수·좌석만) */
export const SECRET_DAY_KEYS = ["points", "verdictCount", "execution"];

/**
 * 공개 전 비밀 판정(VS1~VS3). pages = [{ who, dayKeys(그 페이지가 받은 day 의 키), dots("n/N"|null), flips(뒤집힌 카드 수), votes(가리킨 수 글|null) }], wantDots = "n/N".
 * VS1 어느 페이지의 자료에도 남의 선택·집계·정체 값이 없다 · VS2 모든 페이지가 같은 점(고른 수)을 본다 · VS3 화면에 결과 글·뒤집힌 표가 없다.
 */
export function secretChecks(pages, wantDots) {
  const labels = {
    VS1: "공개 전 자료에 남의 선택·집계·정체 값이 없다",
    VS2: `모든 페이지가 같은 수(${wantDots})를 점으로 본다`,
    VS3: "공개 전 화면에 뒤집힌 표나 득표 글이 없다",
  };
  if (!Array.isArray(pages) || pages.length === 0 || typeof wantDots !== "string" || pages.some((p) => !Array.isArray(p.dayKeys) || !isNum(p.flips))) return Object.entries(labels).map(([id, l]) => noMeasure(id, l, "pages·wantDots"));
  const bad1 = [];
  const bad2 = [];
  const bad3 = [];
  for (const p of pages) {
    const leaked = p.dayKeys.filter((k) => SECRET_DAY_KEYS.includes(k));
    if (leaked.length > 0) bad1.push(`${p.who} day.${leaked.join("·day.")}`);
    if (p.dots !== wantDots) bad2.push(`${p.who} ${p.dots}`);
    if (p.flips > 0 || (p.votes ?? null) !== null) bad3.push(`${p.who} 뒤집힌 표 ${p.flips} · 득표 글 ${p.votes ?? "없음"}`);
  }
  return [result("VS1", labels.VS1, bad1), result("VS2", labels.VS2, bad2), result("VS3", labels.VS3, bad3)];
}

/**
 * 최후 변론 채팅 판정(DF1·DF2, 결정 0130-3). pages = [{ who, accused(지목당한 사람인가), canType(입력할 수 있나), sheets(유언 시트 수), pinSeat }], accusedSeat = 지목당한 좌석.
 * DF1 지목당한 사람만 쓸 수 있고 나머지는 잠긴다 · DF2 유언 시트가 어디에도 없고 핀 조명이 지목당한 사람을 비춘다.
 */
export function defenseChatChecks(pages, { accusedSeat }) {
  const labels = { DF1: "변론 동안 지목당한 사람만 채팅을 쓴다", DF2: "유언 시트는 없고 핀 조명이 지목당한 사람을 비춘다" };
  if (!Array.isArray(pages) || !pages.some((p) => p.accused) || !pages.some((p) => !p.accused) || !isNum(accusedSeat)) return Object.entries(labels).map(([id, l]) => noMeasure(id, l, "지목당한 사람과 나머지 페이지"));
  const bad1 = [];
  const bad2 = [];
  for (const p of pages) {
    if (p.canType !== p.accused) bad1.push(`${p.who} 입력 ${p.canType ? "가능" : "잠김"}`);
    if (p.sheets !== 0) bad2.push(`${p.who} 시트 ${p.sheets}개`);
    if (p.pinSeat !== accusedSeat) bad2.push(`${p.who} 핀 좌석 ${p.pinSeat}(기대 ${accusedSeat})`);
  }
  return [result("DF1", labels.DF1, bad1), result("DF2", labels.DF2, bad2)];
}

/**
 * 폰별 유언 시트 기하 판정(WF-G1~WF-G4, P22-8). m = { vw, vh(보이는 영역 높이: 키보드 올림이면 vh − K), sheet, save, close, area } (각 { left, top, right, bottom, width, height }), kb = 키보드를 올렸는가.
 * G1 키보드 위 시트의 스크롤 영역 또는 평소 시트의 외곽이 화면 안 · G2 조작 겹침 없음 · G3 탭 크기 ≥ 44 · G4 글칸과 [저장]가 보임.
 */
export function willSheetChecks(m, { kb = false } = {}) {
  const where = kb ? "(키보드 올림)" : "(키보드 닫힘)";
  const labels = {
    "WF-G1": `시트의 보이는 영역이 화면 안이다 ${where}`,
    "WF-G2": `[저장]·[닫기]·글칸이 서로 가려지지 않는다 ${where}`,
    "WF-G3": `[저장]·[닫기]가 누르기 44 이상이다 ${where}`,
    "WF-G4": `글칸과 [저장]가 보이는 영역 안에 있다 ${where}`,
  };
  const parts = m && rectOk(m.sheet) && rectOk(m.save) && rectOk(m.close) && rectOk(m.area) && isNum(m.vw) && isNum(m.vh);
  if (!parts) return Object.entries(labels).map(([id, l]) => noMeasure(id, l, "sheet·save·close·area"));
  const { sheet, save, close, area } = m;
  const visible = kb && rectOk(m.layer) ? m.layer : sheet;
  const visibleTop = Math.max(m.vTop ?? 0, visible.top);
  const visibleBottom = Math.min(m.vh, visible.bottom);
  const bad1 = [];
  if (visible.top < (m.vTop ?? 0) - OVERLAP_EPS) bad1.push(`윗변 ${fmt(visible.top)}`);
  if (visible.bottom > m.vh + OVERLAP_EPS) bad1.push(`아랫변 ${fmt(visible.bottom)} > ${fmt(m.vh)}`);
  const bad2 = [];
  for (const [a, b, na, nb] of [[save, close, "[저장]", "[닫기]"], [save, area, "[저장]", "글칸"], [close, area, "[닫기]", "글칸"]]) if (overlaps(a, b)) bad2.push(`${na}·${nb} 겹침`);
  const bad3 = [];
  if (save.height + OVERLAP_EPS < TAP_MIN) bad3.push(`[저장] 높이 ${fmt(save.height)}`);
  if (close.height + OVERLAP_EPS < TAP_MIN || close.width + OVERLAP_EPS < TAP_MIN) bad3.push(`[닫기] ${fmt(close.width)}x${fmt(close.height)}`);
  const bad4 = [];
  for (const [name, r] of [["글칸", area], ["저장", save]]) {
    if (r.top < visibleTop - OVERLAP_EPS || r.bottom > visibleBottom + OVERLAP_EPS || r.left < -OVERLAP_EPS || r.right > m.vw + OVERLAP_EPS) bad4.push(`${name} ${fmt(r.left)},${fmt(r.top)} ~ ${fmt(r.right)},${fmt(r.bottom)} (보이는 높이 ${fmt(visibleTop)}~${fmt(visibleBottom)})`);
  }
  return [result("WF-G1", labels["WF-G1"], bad1), result("WF-G2", labels["WF-G2"], bad2), result("WF-G3", labels["WF-G3"], bad3), result("WF-G4", labels["WF-G4"], bad4)];
}

// ---- 읽기 ----

/** 공개 전 비밀 읽기: 받은 자료의 키와 화면의 점·카드 */
async function readSecret(x) {
  const g = await readGame(x.page);
  return {
    who: x.who,
    dayKeys: Object.keys(x.tracker.last()?.day ?? {}),
    dots: g?.moment?.dots ?? null,
    flips: (g?.moment?.flips.yes ?? 0) + (g?.moment?.flips.no ?? 0),
    votes: g?.moment?.votes ?? null,
    buttons: g?.verdictBtns.length ?? 0,
  };
}

/** 유언 시트 사각형 읽기 */
function readWillSheet(page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-will-sheet="will"]');
    if (!root) return null;
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const vv = window.visualViewport;
    return {
      vw: window.innerWidth,
      vh: vv ? vv.height + vv.offsetTop : window.innerHeight,
      vTop: vv?.offsetTop ?? 0,
      sheet: rectOf(root),
      layer: rectOf(root.closest(".mf-will-layer")),
      save: rectOf(root.querySelector("[data-will-save]")),
      close: rectOf(root.querySelector(".mf-sheet__close")),
      area: rectOf(root.querySelector("textarea")),
      value: root.querySelector("textarea")?.value ?? null,
    };
  });
}

// ---- 흐름 ----

export function makeDayFlows({ recorder, attempt, openGame, closeGame, allAt, untilGame, gameGH, GAME_HOST_NICK }) {
  const WILL_PRE = "미리 써 둔 유언이에요";
  const SPEECH = "저는 정말 아니에요";

  const recLines = (rec, sc, lines, suffix = "") => {
    for (const l of lines) rec(sc, l.id, `${l.label}${suffix}`, l.ok, l.detail);
  };

  /** 토론에서 도구의 [유언] 시트를 연다 */
  async function openWill(page) {
    await openTableDockPane(page, "tools");
    await page.locator("[data-will-button]").first().click({ timeout: 4000 });
    await page.locator('[data-will-sheet="will"] textarea').waitFor({ timeout: 4000 });
  }

  /** 토론에서 방장이 미리 유언을 써 저장한다 — [저장] 을 누르면 시트가 닫힌다 */
  async function writeWillEarly(hp, text) {
    await openWill(hp);
    await hp.locator('[data-will-sheet="will"] textarea').fill(text);
    await hp.locator("[data-will-save]").click({ timeout: 4000 });
    await hp.waitForSelector('[data-will-sheet="will"]', { state: "detached", timeout: 4000 });
  }

  // ---- vote-secret: 동시 지목과 생사 투표가 공개 전에는 수만 보이고, 공개는 모두 같은 순간이다 ----
  async function voteSecretFlow(ctx) {
    const id = "vote-secret";
    const rec = recorder(ctx);
    // 사람 셋(방장 + 참가자 둘) + 봇 하나. 봇은 방장을 가리키고 [처형]에 던진다
    const game = await openGame(ctx, id, { guests: 2, bots: 1, role: "citizen", vote: { exec: "yes", pick: "host" }, to: "discussion", hostNick: GAME_HOST_NICK });
    try {
      const { hp, ht, hostSeat, guests } = game;
      const [ga, gb] = guests;
      const humans = [{ who: "방장", page: hp, tracker: ht }, { who: "참가자1", page: ga.page, tracker: ga.tracker }, { who: "참가자2", page: gb.page, tracker: gb.tracker }];
      const readAll = () => Promise.all(humans.map(readSecret));
      const untilDots = (want) => attempt(() => Promise.all(humans.map((x) => untilGame(x.page, (g) => g.moment?.dots === want, 5000, `고른 수 ${want}`))));

      // 지목: 참가자 하나는 아직 고르지 않은 채로 비밀을 읽는다
      await skipTo(hp, ht, "nomination");
      await allAt(humans.map((x) => x.page), "nomination");
      await tapTurnPick(ga.page, hostSeat);
      await tapTurnPick(hp, ga.seat);
      const p3 = await untilDots("3/4");
      rec(`${id}/pick`, "VS0", "방장·참가자·봇이 고르면 모든 화면에서 점이 세 개 켜진다", p3.ok, p3.detail);
      recLines(rec, `${id}/pick`, secretChecks(await readAll(), "3/4"));
      await tapTurnPick(gb.page, hostSeat);
      const shown = await attempt(() => Promise.all(humans.map((x) => untilGame(x.page, (g) => g.moment?.kind === "point-result", 9000, "지목 공개"))));
      const reads = await Promise.all(humans.map((x) => readGame(x.page)));
      rec(`${id}/point`, "VS4", "모두 고르면 공개되고, 모든 화면이 3명이 방장을 가리켰다고 말한다", shown.ok && reads.every((g) => g.moment?.votes === 3 && g.moment.title === GAME_HOST_NICK), shown.ok ? JSON.stringify(reads.map((g) => [g.moment?.title, g.moment?.votes])) : shown.detail);

      // 생사 투표: 지목당한 방장은 단추가 없다
      await ht.waitFor((v) => v.phase === "defense", 9000, "최후 변론");
      await skipTo(hp, ht, "verdict");
      const open = await attempt(() => Promise.all([ga, gb].map((g) => untilGame(g.page, (x) => x.verdictBtns.length === 2, 5000, "투표 단추"))));
      rec(`${id}/cast`, "VS5", "참가자 둘에게 [처형]·[살리기] 단추가 나온다", open.ok, open.detail);
      if (!open.ok) return;
      await chooseVerdict(ga.page, true);
      const c2 = await untilDots("2/3");
      rec(`${id}/cast`, "VS6", "참가자 하나와 봇이 던지면 모든 화면에서 점이 두 개 켜진다", c2.ok, c2.detail);
      const cast = await readAll();
      recLines(rec, `${id}/cast`, secretChecks(cast, "2/3"));
      rec(`${id}/cast`, "VS7", "지목당한 사람에게는 투표 단추가 없다", cast[0].buttons === 0, `단추 ${cast[0].buttons}개`);
      // 바꿔 던져도 남에게는 아무 변화가 없다
      await sleep(400); // 같은 사람의 연타 방어 간격
      await chooseVerdict(ga.page, false);
      recLines(rec, `${id}/change`, secretChecks(await readAll(), "2/3"), " (바꿔 던진 뒤)");
      const flips = await attempt(() => Promise.all(humans.map((x) => untilGame(x.page, (g) => g.moment?.kind === "verdict-result" && g.moment.flips.covered === 0, 14_000, "표가 모두 뒤집힘"))));
      const fin = await Promise.all(humans.map((x) => readGame(x.page)));
      // 투표자 셋(참가자 둘·봇)의 표가 뒤집힌다. 봇은 [처형], 바꿔 던진 참가자는 [살린다], 안 던진 한 명은 살린다로 센다
      rec(`${id}/flip`, "VS8", "공개에서 모든 화면이 같은 표(처형 1 · 살리기 2)를 이름 없이 본다", flips.ok && fin.every((g) => g.moment?.flips.yes === 1 && g.moment.flips.no === 2), flips.ok ? JSON.stringify(fin.map((g) => g.moment?.flips)) : flips.detail);
      const night = await attempt(() => ht.waitFor((v) => v.phase !== "verdict", 14_000, "부결 뒤 다음 단계"));
      rec(`${id}/flip`, "VS9", "과반에 못 미치면 처형 없이 넘어간다", night.ok && ht.last().phase !== "execution" && ht.last().day?.noExecution?.reason === "rejected", `단계 ${ht.last().phase}`);
      await gameGH(ctx, id, "verdict", game.host);
    } finally {
      await closeGame(game);
    }
  }

  // ---- will-flow: 지목당한 사람은 말로 변론하고, 처형된 사람이 써 둔 유언은 공개되지 않는다 ----
  async function willFlow(ctx) {
    const id = "will-flow";
    const rec = recorder(ctx);
    const game = await openGame(ctx, id, { guests: 1, bots: 2, role: "citizen", vote: { exec: "yes", pick: "host" }, to: "discussion", hostNick: GAME_HOST_NICK });
    try {
      const { hp, ht, hostSeat, guests } = game;
      const [g] = guests;
      const pages = [{ who: "방장", page: hp, tracker: ht, accused: true }, { who: "참가자", page: g.page, tracker: g.tracker, accused: false }];
      const pre = await attempt(() => writeWillEarly(hp, WILL_PRE));
      rec(`${id}/write`, "WF0", "토론에서 도구의 [유언] 으로 미리 유언을 써 저장한다", pre.ok, pre.detail);
      if (!pre.ok) return;
      await skipTo(hp, ht, "nomination");
      await skipTo(hp, ht, "defense");
      await allAt(pages.map((p) => p.page), "defense");
      await Promise.all(pages.map((p) => settle(p.page)));
      const reads = await Promise.all(pages.map(async (p) => {
        await openTableDockPane(p.page, "chat");
        const input = p.page.locator("[data-chat-input]");
        const canType = await input.count() > 0 && await input.first().evaluate((el) => !el.disabled && !el.readOnly);
        return { who: p.who, accused: p.accused, canType, sheets: (await readGame(p.page)).willSheets, pinSeat: await p.page.evaluate(() => window.__mfPin?.seat ?? null) };
      }));
      recLines(rec, `${id}/defense`, defenseChatChecks(reads, { accusedSeat: hostSeat }));
      const said = await attempt(async () => {
        await hp.locator("[data-chat-input]").fill(SPEECH);
        await hp.locator("[data-chat-send]").click({ timeout: 4000 });
        await g.page.waitForFunction((t) => document.body.innerText.includes(t), SPEECH, { timeout: 4000 });
      });
      rec(`${id}/defense`, "DF3", "지목당한 사람의 변론이 다른 사람 화면에 보인다", said.ok, said.detail);
      await skipTo(hp, ht, "verdict");
      await untilGame(g.page, (x) => x.verdictBtns.length === 2, 6000, "투표 단추");
      await chooseVerdict(g.page, true);
      await skipTo(hp, ht, "execution");
      // 정체 공개와 그 뒤 밤·아침까지 참가자 화면과 자료에 써 둔 글이 한 번도 없다
      await g.page.evaluate((t) => {
        window.__willSeen = 0;
        const look = () => { if (document.body.innerText.includes(t)) window.__willSeen += 1; };
        window.__willTimer = setInterval(look, 60);
      }, WILL_PRE);
      const fate = await attempt(() => untilGame(g.page, (x) => x.moment?.kind === "execution", 8000, "정체 공개 글"));
      rec(`${id}/execution`, "WF1", "처형 단계에서 참가자가 정체 공개 글을 본다", fate.ok, fate.detail);
      await ht.waitFor((v) => v.phase === "night" || v.phase === "answerReveal" || v.phase === "ended", 14_000, "처형 뒤 단계");
      const seen = await g.page.evaluate(() => { clearInterval(window.__willTimer); return window.__willSeen; });
      const inData = JSON.stringify(g.tracker.last() ?? {}).includes(WILL_PRE);
      rec(`${id}/execution`, "WF2", "처형된 사람의 유언은 남의 화면과 자료 어디에도 없다", seen === 0 && !inData, `화면 ${seen}번 · 자료 ${inData ? "있음" : "없음"}`);
    } finally {
      await closeGame(game);
    }
  }

  // ---- will-flow-sizes: 화면별 유언 시트 기하와 키보드 올림 ----
  async function willSizesFlow(ctx) {
    const id = "will-flow-sizes";
    const rec = recorder(ctx);
    // 짧은 가로 화면은 키보드 위에 150px가 남는 조건으로 검사한다.
    const K = Math.min(336, ctx.size.h - 150);
    const opening = [0, 25, 55, 76, 92, 128, 170, 230].filter((loss) => loss < K).concat(K);
    const game = await openGame(ctx, id, { guests: 0, bots: 3, role: "citizen", vote: { exec: "yes", pick: "host" }, to: "discussion", hostNick: GAME_HOST_NICK, hostInitScripts: [installFakeViewport] });
    try {
      const { hp, ht } = game;
      await openWill(hp);
      await settle(hp);
      const sc = `${id}/sheet`;
      const closed = await readWillSheet(hp);
      recLines(rec, sc, willSheetChecks(closed, { kb: false }), ` (${ctx.size.label})`);
      // 글칸에 초점을 주고 가시 높이를 줄인다. 시트와 글칸의 크기는 유지한다.
      const paper = '[data-will-sheet="will"]';
      await hp.locator(`${paper} textarea`).focus();
      const up = await sampleKeyboardMotion(hp, paper, opening);
      const open = await readWillSheet(hp);
      recLines(rec, sc, willSheetChecks(open, { kb: true }), ` (${ctx.size.label}, K ${K})`);
      rec(sc, "WF-G5", `키보드를 올려도 시트가 접히지 않는다`, ht.last().phase === "discussion" && open !== null, `단계 ${ht.last().phase}`);
      const sameSize = (a, b) => !!a && !!b && Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
      rec(sc, "WF-G6", "키보드가 열려도 글칸과 시트의 너비와 높이를 유지한다",
        sameSize(closed?.area, open?.area) && sameSize(closed?.sheet, open?.sheet), `글칸 ${closed?.area?.height} → ${open?.area?.height} · 시트 ${closed?.sheet?.height} → ${open?.sheet?.height}`);
      const down = await sampleKeyboardMotion(hp, paper, opening.slice(0, -1).reverse());
      rec(sc, "WF-G8", "열릴 때는 올라가기만 하고 닫힐 때는 내려가기만 한다",
        keyboardMovesInOneDirection(up, -1) && keyboardMovesInOneDirection(down, 1), `열림 ${up.join(",")} · 닫힘 ${down.join(",")}`);
      await hp.locator("[data-sheet-layer]:not([data-writing-keyboard])").waitFor();
      const restored = await readWillSheet(hp);
      rec(sc, "WF-G7", "키보드를 닫으면 같은 크기의 시트가 제자리로 돌아온다", sameSize(closed?.sheet, restored?.sheet)
        && Math.abs(closed.sheet.top - restored.sheet.top) <= 1);
    } finally {
      await closeGame(game);
    }
  }

  return { voteSecretFlow, willFlow, willSizesFlow };
}
