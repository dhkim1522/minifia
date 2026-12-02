import {
  chooseVerdict,
  SetupError,
  closeSheet,
  installFakeViewport,
  openRoleCard,
  openTableDockPane,
  openTestSheet,
  readChatLines,
  readGame,
  readPeoplePages,
  selectRoleCardTab,
  settle,
  setBots,
  shot,
  showPeopleTarget,
  skipTo,
  sleep,
  startGame,
  tapTurnPick,
  typeAndSendChat,
} from "./browser.mjs";
import { rectInside, TAP_MIN } from "./lib.mjs";

function dockMode(page, name) {
  return page.locator(`[data-table-dock][data-dock-open="${name}"]`);
}

async function nicknameColor(parent, seat) {
  const name = parent.locator(`[data-player-name="${seat}"]`).last();
  return await name.count() > 0 ? await name.evaluate((element) => getComputedStyle(element).color) : null;
}

async function peoplePage(page) {
  return page.locator('[data-dock-pane="people"] [data-table-seat]').evaluateAll((cards) => cards.map((card) => {
    const { left, right, top, bottom, width, height } = card.getBoundingClientRect();
    return { seat: Number(card.getAttribute("data-table-seat")), self: card.hasAttribute("data-table-self"), vote: card.hasAttribute("data-pick"),
      disabled: card.matches(":disabled"), ally: card.hasAttribute("data-night-ally"), rect: { left, right, top, bottom, width, height } };
  }));
}

function peoplePagesFit(pages, size) {
  const viewport = { left: 0, top: 0, right: size.w, bottom: size.h };
  const perPage = size.w >= 720 ? 8 : 4;
  const first = pages[0]?.[0]?.rect;
  return first !== undefined && pages.every((cards) => cards.length > 0 && cards.length <= perPage &&
    cards.every(({ rect }) => rectInside(rect, viewport) && rect.width >= TAP_MIN && rect.height >= TAP_MIN &&
      Math.abs(rect.top - first.top) <= 1 && Math.abs(rect.height - first.height) <= 1));
}

async function widePeoplePaneFits(page) {
  const people = await page.locator('[data-dock-pane="people"]').boundingBox();
  const tabs = await page.locator('.mf-game-dock__tabs').boundingBox();
  return !!people && !!tabs && people.width > 480 && people.width <= 720 && tabs.width <= 480 &&
    Math.abs(people.x + people.width / 2 - tabs.x - tabs.width / 2) <= 1 &&
    await page.locator('[data-people-page]').count() === 0;
}

async function checkPregameRoster(ctx, page, control, rec, id, phase, shotPath) {
  const short = { w: 1024, h: 480, label: "1024x480" };
  const narrow = { w: 719, h: 480, label: "719x480" };
  for (const size of [ctx.size, narrow, short]) {
    await page.setViewportSize({ width: size.w, height: size.h });
    await openTableDockPane(page, "people");
    await settle(page);
    const pane = await page.locator('[data-dock-pane="people"]').boundingBox();
    const card = await control.boundingBox();
    const people = await peoplePage(page);
    const rosterFits = size.w >= 720
      ? people.length === 8 && await widePeoplePaneFits(page)
      : people.length === 4 && await page.locator('[data-people-page]').count() === 1;
    const operable = await control.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    const guideBottom = await page.locator('[data-first-game-guide="clue"] .mf-first-guide__info').evaluateAll((notes) =>
      Math.max(0, ...notes.filter(el => getComputedStyle(el).visibility === "visible").map(el => el.getBoundingClientRect().bottom)));
    rec(id, `FB-${phase}-${size.label}`, "역할·단서 화면의 참가자 판은 가운데이며 중앙 조작을 가리지 않는다",
      rosterFits && peoplePagesFit([people], size) &&
      !!card && !!pane && card.y >= 0 && card.y + card.height <= pane.y + 1 && guideBottom <= pane.y + 1 && operable,
      JSON.stringify({ card, pane, guideBottom, operable }));
    if (ctx.shots) await shot(page, shotPath({ ...ctx, size }, `eight-player-${phase.toLowerCase()}`));
  }
}

export function makeWideRosterFlow({ recorder, startHost, openGuest, shotPath }) {
  return async function wideRosterFlow(ctx) {
    const id = ctx.size.mobile === false ? "wide-roster-pc" : "wide-roster";
    const rec = recorder(ctx);
    const { page, tracker } = await startHost(ctx, id);
    const { guest, seat } = await openGuest(ctx, "첫날친구");
    try {
      await openTestSheet(page);
      await setBots(page, tracker, 6);
      await startGame(page, tracker);
      await openTableDockPane(page, "people");
      const openingTarget = await showPeopleTarget(page, `[data-table-seat="${seat}"][data-suspect-holdable]`);
      await holdCard(page, openingTarget, ctx.size.mobile !== false, () => sleep(800));
      await tracker.waitFor((view) => view.me.suspectTo === seat, 3500, "역할 카드에서 의심 표시");
      rec(id, "FB-ROLE-SUSPECT", "역할을 확인하는 동안에도 참가자 카드로 의심을 표시할 수 있다", tracker.last().phase === "roleReveal");
      if (ctx.size.mobile === false) {
        const role = page.locator(".mf-card");
        await checkPregameRoster(ctx, page, role, rec, id, "ROLE", shotPath);
        await role.click();
        if (await page.locator(".mf-card--front").count() === 0) await role.click();
        await page.locator("[data-role-ready]").click();
        await tracker.waitFor((view) => view.me.roleReady === true, 3500, "낮은 창의 내 역할 확인");
        const keptOpenForRole = await dockMode(page, "people").count() === 1;
        await page.locator('[data-dock-tab="people"]').click();
        await skipTo(page, tracker, "keyword");
        await openTableDockPane(page, "people");
        await checkPregameRoster(ctx, page, page.locator("[data-keyword-card]"), rec, id, "KEYWORD", shotPath);
        const answer = "차분한 분위기";
        const input = page.locator("[data-answer-input]");
        await input.click();
        await input.fill(answer);
        await page.locator("[data-answer-send]").click();
        await tracker.waitFor((view) => view.me.answer?.text === answer && view.me.answer.final === true, 3500, "낮은 창의 단서 접수");
        rec(id, "FB-PREGAME-ACTIONS", "낮은 PC 창에서 참가자 판을 연 채 역할 확인과 단서 제출을 완료한다",
          keptOpenForRole && await dockMode(page, "people").count() === 1);
        await page.setViewportSize({ width: ctx.size.w, height: ctx.size.h });
      }
      await page.locator('[data-dock-tab="people"]').click();
      await skipTo(page, tracker, "discussion");
      await guest.tracker.waitFor((view) => view.phase === "discussion", 4000, "친구 화면의 첫 토론");
      await openTableDockPane(guest.page, "people");
      const lookPages = await readPeoplePages(guest.page, peoplePage);
      const selectedLook = guest.page.locator('[data-table-seat][aria-pressed="true"]');
      const touch = ctx.size.mobile !== false;
      if (ctx.shots) await shot(guest.page, shotPath(ctx, "eight-player-roster"));
      if (ctx.size.w >= 720) {
        const cards = lookPages[0];
        rec(id, "FB0", "넓은 방에서 내 카드를 포함한 8명이 한 줄에 표시되고 하단 탭은 가운데에 있다",
          peoplePagesFit(lookPages, ctx.size) && lookPages.length === 1 && new Set(cards.map(card => card.seat)).size === 8 &&
          cards[0]?.self && cards[0]?.seat === seat && await widePeoplePaneFits(guest.page));
        const last = guest.page.locator(`[data-table-seat="${cards.at(-1).seat}"]`);
        if (touch) await last.tap();
        else await last.press("Enter");
        rec(id, "FB0a", "오른쪽 끝 참가자를 바로 선택해 바라본다", await last.getAttribute("aria-pressed") === "true");
        if (!touch) {
          await guest.page.setViewportSize({ width: 700, height: ctx.size.h });
          await guest.page.locator('[data-people-page]').filter({ hasText: '2/2' }).waitFor({ timeout: 3000 });
          rec(id, "FB0b", "창을 좁혀도 마지막으로 고른 참가자와 키보드 초점을 유지한다",
            await last.evaluate(card => document.activeElement === card && card.getAttribute("aria-pressed") === "true"));
          await guest.page.setViewportSize({ width: ctx.size.w, height: ctx.size.h });
          await guest.page.locator('[data-people-page]').waitFor({ state: 'detached', timeout: 3000 });
          rec(id, "FB0c", "창을 다시 넓히면 초점을 유지한 채 8명이 한 줄로 돌아온다",
            await last.evaluate(card => document.activeElement === card) && await widePeoplePaneFits(guest.page));
        }
        return;
      }
      const beforeSwipe = await selectedLook.evaluateAll(cards => cards.map(c => c.getAttribute("data-table-seat")));
      rec(id, "FB0", "8인 참가자 보기에서 내 카드가 첫 칸에 있고 두 페이지의 높이가 같다",
        peoplePagesFit(lookPages, ctx.size) && lookPages.length === 2 && lookPages.every(cards => cards.length === 4)
        && lookPages[0][0].self && lookPages[0][0].seat === seat && lookPages.flat().filter(card => card.self).length === 1);
      await swipe(guest.page, `[data-table-seat="${lookPages[0][2].seat}"]`, -1, touch, "x", 780);
      await guest.page.locator("[data-people-page]").filter({ hasText: "2/2" }).waitFor({ timeout: 3000 });
      rec(id, "FB0a", "참가자 카드를 옆으로 밀어도 다음 페이지로 넘어간다", (await peoplePage(guest.page))[0]?.seat === lookPages[1][0]?.seat);
      const previous = guest.page.locator("[data-people-prev]");
      // CDP의 연속 touchMove → 탭은 기존 카드와 일반 버튼에서도 후속 click을 만들지 않는다.
      await previous.click();
      await guest.page.locator("[data-people-page]").filter({ hasText: "1/2" }).waitFor({ timeout: 3000 });
      const afterSwipe = await selectedLook.evaluateAll(cards => cards.map(c => c.getAttribute("data-table-seat")));
      rec(id, "FB0b", "길게 누른 뒤 밀면 딱지나 바라보기 없이 페이지를 넘긴다",
        guest.tracker.last().me.suspectTo === undefined && JSON.stringify(beforeSwipe) === JSON.stringify(afterSwipe));

    } finally {
      await guest.context.close().catch(() => {});
    }
  };
}

async function swipe(page, selector, direction, mobile, axis = "y", beforeMove = 0) {
  const area = await page.locator(selector).boundingBox();
  if (!area) throw new Error(`스와이프 영역이 보이지 않음: ${selector}`);
  const x = Math.round(area.x + area.width / 2);
  const y = Math.round(area.y + area.height / 2);
  const point = (distance) => ({ x: x + (axis === "x" ? direction * distance : 0), y: y + (axis === "y" ? direction * distance : 0) });
  if (!mobile) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    if (beforeMove) await sleep(beforeMove);
    const end = point(76);
    await page.mouse.move(end.x, end.y, { steps: 5 });
    await page.mouse.up();
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    if (beforeMove) await sleep(beforeMove);
    for (const distance of [18, 36, 54, 76]) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point(distance)] });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await cdp.detach().catch(() => {});
  }
}

async function holdCard(page, card, mobile, whilePressed) {
  const area = await card.boundingBox();
  if (!area) throw new Error("길게 누를 참가자 카드가 보이지 않음");
  const x = Math.round(area.x + area.width / 2);
  const y = Math.round(area.y + area.height / 2);
  if (!mobile) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    try { await whilePressed(); }
    finally { await page.mouse.up(); }
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    try { await whilePressed(); }
    finally { await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); }
  } finally {
    await cdp.detach().catch(() => {});
  }
}

async function outlineAt(card, times) {
  return card.locator("[data-suspect-hold] rect").evaluate((rect, samples) => {
    const animation = rect.getAnimations()[0];
    if (!animation) return [];
    const current = animation.currentTime;
    animation.pause();
    const result = samples.map((time) => {
      animation.currentTime = time;
      const style = getComputedStyle(rect);
      return { shown: style.visibility === "visible", remaining: Number.parseFloat(style.strokeDashoffset) };
    });
    animation.currentTime = current;
    animation.play();
    return result;
  }, times);
}

const GAME_RAILS = [".mf-game__header", ".mf-game__panel"];

const readPublicNight = (page) => page.evaluate(() => ({
  nightSeats: window.__mfWorld?.nightSeats?.()?.map(({ seat, x, z }) => ({ seat, x, z })).sort((a, b) => a.seat - b.seat) ?? [],
  signals: document.querySelectorAll("[data-table-night] .mf-world__tag, [data-table-night] [data-ring-kind], [data-table-night] [data-night-mark]").length,
}));

export function makeNightDockFlow({ recorder, openGame, closeGame, checkRoomWidth }) {
  return async function nightDockFlow(ctx) {
    const id = ctx.size.mobile === false ? "night-dock-pc" : "night-dock";
    const rec = recorder(ctx);
    const game = await openGame(ctx, id, { guests: 2, bots: 5, role: "mafia", vote: { exec: "no", pick: "other" }, to: "night" });
    try {
      const { hp, ht, guests } = game;
      const observer = guests.find(g => g.tracker.last()?.me.role !== "mafia");
      if (!observer) throw new SetupError("재즈 바 밤의 시민 편 관찰자를 찾지 못함");
      const targets = '[data-dock-pane="people"] [data-night-targets]';
      const active = [{ page: hp, tracker: ht }, ...guests];
      await Promise.all(active.map(async ({ page, tracker }) => {
        const ready = tracker.last()?.me.role === "citizen" ? "[data-night-done]" : targets;
        await page.locator(ready).waitFor({ timeout: 8000 });
        await page.waitForFunction(() => window.__mfWorld?.nightSeats?.()?.length === 8, undefined, { timeout: 5000 });
      }));
      const cards = await readPeoplePages(hp, peoplePage);
      const wide = ctx.size.w >= 720;
      const touch = ctx.size.mobile !== false;
      await checkRoomWidth(ctx, id, hp, GAME_RAILS, ['.mf-game-dock__tabs']);
      if (wide) rec(id, "ND-WIDE", "넓은 방의 밤 참가자 판은 하단 탭 가운데에 8명을 한 줄로 배치한다", await widePeoplePaneFits(hp));
      const allies = ht.last().me.allies ?? [];
      rec(id, "ND1", "밤 참가자 8명 중 나와 동료는 표시되며 암살 대상으로 고를 수 없다",
        peoplePagesFit(cards, ctx.size) && cards.length === (wide ? 1 : 2) && cards.every(p => p.length === (wide ? 8 : 4)) &&
        new Set(cards.flat().map(c => c.seat)).size === 8 && cards.flat().filter(c => c.vote && !c.disabled).length === 7 - allies.length &&
        cards.flat().filter(c => c.ally && c.disabled && allies.includes(c.seat)).length === allies.length &&
        cards[0]?.[0]?.self && cards[0][0].disabled && await hp.locator('[data-phase-event="night-action"]').count() === 0);

      const publicBefore = await readPublicNight(observer.page);
      const ownBefore = await readPublicNight(hp);
      const face = (seat) => `[data-face="${seat}"]`;
      const eligible = (card) => card.vote && !card.disabled;
      const firstSeat = cards[0].find(eligible).seat;
      const secondSeat = (wide ? cards[0].findLast(eligible) : cards[1].find(eligible)).seat;
      if (!wide) {
        await swipe(hp, face(firstSeat), -1, touch, "x");
        await hp.locator("[data-people-page]").filter({ hasText: "2/2" }).waitFor({ timeout: 3000 });
        rec(id, "ND2", "후보 카드를 가로로 밀면 선택 없이 페이지를 넘긴다", ht.last().me.pick === undefined &&
          await hp.locator('[data-face][aria-pressed="true"]').count() === 0);
      }
      const selected = hp.locator(face(secondSeat));
      let markColor;
      await holdCard(hp, selected, ctx.size.mobile !== false, async () => {
        markColor = await selected.locator("[data-suspect-hold]").evaluate((el) => getComputedStyle(el).stroke);
        await sleep(800);
      });
      await ht.waitFor((view) => view.me.suspectTo === secondSeat, 3500, "밤에 의심 표시");
      await observer.tracker.waitFor((view) => view.day?.suspects?.some((note) => note.to === secondSeat && note.from === game.hostSeat),
        3500, "밤의 공개 의심 표시");
      rec(id, "ND-SUSPECT", "밤 길게 누르기에는 #F2556A가 보이며 의심만 붙고 직업 행동은 선택되지 않는다",
        markColor === "rgb(242, 85, 106)" && ht.last().me.pick === undefined && observer.tracker.last().me.pick === undefined, markColor);
      await selected.click();
      await ht.waitFor(view => view.me.pick === secondSeat, 3000, "밤 선택 서버 반영");
      if (!wide) {
        await swipe(hp, face(cards[1].find(c => c.seat !== secondSeat && c.vote && !c.disabled).seat), 1, touch, "x");
        await hp.locator("[data-people-page]").filter({ hasText: "1/2" }).waitFor({ timeout: 3000 });
        await hp.locator("[data-people-next]").click();
      }
      rec(id, "ND3", wide ? "오른쪽 후보를 바로 고르면 선택과 마피아 집계를 표시한다" : "대상 선택과 마피아 집계는 다른 페이지를 거쳐도 유지된다",
        ht.last().me.pick === secondSeat && await selected.getAttribute("aria-pressed") === "true" &&
        await selected.locator(".mv-face__count").count() === 1);
      // CDP로 드래그한 직후에는 합성 탭에서 click 이벤트가 생기지 않을 수 있다.
      await hp.locator('[data-dock-tab="people"]').click();
      await dockMode(hp, "closed").waitFor({ timeout: 3000 });
      await openTableDockPane(hp, "people");
      rec(id, "ND3b", "밤 선택 뒤 참가자 탭을 닫았다 열어도 고른 대상이 표시된다",
        await selected.getAttribute("aria-pressed") === "true" && ht.last().me.pick === secondSeat);
      const observingCitizen = observer.tracker.last().me.role === "citizen";
      if (!observingCitizen) await showPeopleTarget(observer.page, face(secondSeat));
      const publicAfter = await readPublicNight(observer.page);
      const ownAfter = await readPublicNight(hp);
      const stageKey = ({ nightSeats }) => JSON.stringify(nightSeats);
      rec(id, "ND4", "공개 밤 좌석은 두 참가자에게 같고 대상을 골라도 움직이거나 선택 표식이 나타나지 않는다",
        publicBefore.nightSeats.length === 8 && stageKey(publicBefore) === stageKey(ownBefore) &&
        stageKey(publicBefore) === stageKey(publicAfter) && stageKey(publicBefore) === stageKey(ownAfter) &&
        [publicBefore, ownBefore, publicAfter, ownAfter].every(scene => scene.signals === 0));
      rec(id, "ND5", "다른 편의 같은 카드와 수신 상태에는 내 선택과 마피아 집계가 나타나지 않는다",
        (observingCitizen ? await observer.page.locator("[data-night-done]").isEnabled() :
          await observer.page.locator(face(secondSeat)).getAttribute("aria-pressed") === "false") &&
        await observer.page.locator("[data-night-ally]").count() === 0 &&
        await observer.page.locator(".mv-face__count").count() === 0 &&
        observer.tracker.last().me.nightTally === undefined && observer.tracker.last().me.pick === undefined);
      for (const guest of guests) {
        const role = guest.tracker.last()?.me.role;
        if (role === "citizen") {
          await guest.page.locator("[data-night-done]").click();
          await guest.tracker.waitFor(view => view.me.nightDone === true, 3000, "시민의 개인 밤 완료");
          continue;
        }
        const targetSeat = role === "mafia" ? secondSeat : role === "doctor" ? guest.seat : game.hostSeat;
        const target = await showPeopleTarget(guest.page, face(targetSeat));
        await target.click();
        await guest.tracker.waitFor(view => view.me.pick === targetSeat, 3000, "참가자의 밤 선택 서버 반영");
      }
      await ht.waitFor(view => view.phase === "morning", 38_000, "밤 마감 뒤 아침");
      await hp.locator('[data-game-stage][data-phase="morning"]').waitFor({ timeout: 8000 });
      rec(id, "ND6", "아침이 열리면 밤 참가자 선택과 밤 전용 무대 표식이 사라진다",
        await hp.locator("[data-night-targets], [data-table-night]").count() === 0);
      if (ht.last().players.find((p) => p.seat === observer.seat)?.alive !== false &&
          ht.last().players.find((p) => p.seat === game.hostSeat)?.alive !== false) {
        await openTableDockPane(observer.page, "people");
        const target = await showPeopleTarget(observer.page, `[data-table-seat="${game.hostSeat}"][data-suspect-holdable]`);
        await holdCard(observer.page, target, ctx.size.mobile !== false, () => sleep(800));
        await observer.tracker.waitFor((view) => view.me.suspectTo === game.hostSeat, 3500, "아침 의심 표시");
        rec(id, "ND-MORNING-SUSPECT", "아침 참가자 카드에서도 길게 눌러 의심을 표시할 수 있다", observer.tracker.last().me.suspectTo === game.hostSeat);
      }
    } finally {
      await closeGame(game);
    }
  };
}

export function makeTableDockFlow({ recorder, openGame, closeGame, writeSheet, gameGH, checkRoomWidth }) {
  return async function tableDockFlow(ctx) {
    const id = ctx.size.mobile === false ? "table-dock-pc" : "table-dock";
    const sc = `${id}/discussion`;
    const rec = recorder(ctx);
    const game = await openGame(ctx, id, {
      guests: 3,
      bots: 0,
      guestInitScripts: [installFakeViewport],
    });
    try {
      const { host, hp, ht, guests } = game;
      const [first, second] = guests;
      await dockMode(hp, "chat").waitFor({ timeout: 5000 });
      await checkRoomWidth(ctx, sc, hp, GAME_RAILS, ["[data-table-dock]", '[data-dock-pane="chat"]']);
      const initial = await readGame(hp);
      const viewport = { left: 0, top: 0, right: initial.vw, bottom: initial.vh };
      const tabs = initial.tableDock.tabs;
      const usable = tabs.length === 3 && tabs.every((tab) => rectInside(tab, viewport) && tab.height >= TAP_MIN && tab.width >= TAP_MIN);
      rec(sc, "TD1", "토론에서는 채팅을 자동으로 열고 44px 이상인 하단 버튼 세 개를 제공한다",
        usable && initial.hasInput && await hp.locator("[data-dock-pane]").count() === 1, JSON.stringify(tabs));
      await gameGH(ctx, id, "discussion", host);

      await hp.locator("[data-game-menu]").click();
      const menu = hp.getByRole("dialog", { name: "게임 메뉴" });
      rec(sc, "TD2", "상단 메뉴에서 역할과 기록, 소리, 나가기에 접근할 수 있다",
        await menu.getByRole("button", { name: "내 역할" }).count() === 1
        && await menu.locator("[data-sound-button]").count() === 1
        && await menu.getByRole("button", { name: "방 나가기" }).count() === 1);
      await closeSheet(hp, "게임 메뉴");

      await openTableDockPane(hp, "people");
      const roster = hp.locator('[data-dock-pane="people"]');
      await checkRoomWidth(ctx, `${id}/people`, hp, GAME_RAILS, ["[data-table-controls]"]);
      const ownCard = roster.locator(`[data-table-seat="${game.hostSeat}"][data-table-self]`);
      rec(sc, "TD3", "참가자 판 첫 칸은 '나'로 표시하며 지목하거나 의심할 수 없다",
        await roster.locator("[data-table-seat]").count() === 4
        && await roster.locator("[data-table-seat]").first().getAttribute("data-table-seat") === String(game.hostSeat)
        && await ownCard.locator(".mf-table-controls__self-badge").textContent() === "나"
        && await roster.locator("button[data-table-self], [data-table-self][data-suspect-holdable]").count() === 0
        && await roster.locator("[data-pick]").count() === 0
        && await hp.locator("[data-chat-input]").count() === 0);
      const peopleColors = await Promise.all(guests.map(({ seat }) => nicknameColor(roster, seat)));
      const worldColors = await Promise.all(guests.map(({ seat }) => nicknameColor(hp.locator("[data-world-stage]"), seat)));
      await swipe(hp, "[data-dock-handle]", 1, ctx.size.mobile !== false);
      await dockMode(hp, "closed").waitFor({ timeout: 3500 });
      rec(sc, "TD4", "손잡이를 아래로 밀면 펼친 패널이 닫힌다", await hp.locator("[data-dock-pane]").count() === 0);
      await swipe(hp, '[data-dock-tab="people"]', -1, ctx.size.mobile !== false);
      await dockMode(hp, "people").waitFor({ timeout: 3500 });
      rec(sc, "TD4b", "참가자 탭을 위로 밀면 얼굴판이 열린다", await roster.locator("[data-table-seat]").count() === 4);
      await swipe(hp, "[data-dock-handle]", 1, ctx.size.mobile !== false);
      await dockMode(hp, "closed").waitFor({ timeout: 3500 });

      const messages = ["원탁 아래 새 메시지", "가장 최근 메시지"];
      await typeAndSendChat(first.page, messages[0]);
      await typeAndSendChat(second.page, messages[1]);
      const unread = hp.locator("[data-dock-unread]");
      await unread.filter({ hasText: "2" }).waitFor({ timeout: 3500 });
      rec(sc, "TD5", "채팅을 닫아 둔 동안 읽지 않은 상대 메시지 2건을 센다",
        await unread.textContent() === "2" && await hp.locator("[data-chat-log]").count() === 0);
      await openTableDockPane(hp, "chat");
      const lines = await readChatLines(hp);
      rec(sc, "TD6", "채팅을 열면 두 메시지가 보이고 읽지 않은 표시가 사라진다",
        messages.every((text) => lines?.some((line) => line.text === text)) && await unread.count() === 0);
      const chatLog = hp.locator("[data-chat-log]");
      const chatColors = await Promise.all([first, second].map(({ seat }) => nicknameColor(chatLog, seat)));

      const draft = "쓰던 채팅은 남아요";
      const input = hp.locator("[data-chat-input]");
      await input.fill(draft);
      await openTableDockPane(hp, "tools");
      const tools = hp.locator('[data-dock-pane="tools"]');
      const emote = tools.locator('[data-room-tool="reaction"]');
      const willButton = tools.locator("[data-will-button]");
      const [emoteBox, willBox] = await Promise.all([emote.boundingBox(), willButton.boundingBox()]);
      rec(sc, "TD7", "더 보기에는 왼쪽 감정 표현과 오른쪽 유언만 있다",
        await hp.getByRole("button", { name: "더 보기", exact: true }).getAttribute("aria-expanded") === "true"
        && await tools.locator('.mf-room-toolbar > button').count() === 2
        && !!emoteBox && !!willBox && emoteBox.y === willBox.y && emoteBox.x < willBox.x);
      await openTableDockPane(hp, "people");
      const firstCard = roster.locator(`[data-table-seat="${first.seat}"]`);
      rec(sc, "TD8A", "참가자 카드에서만 의심 편집 단축키를 제공한다",
        await roster.locator("[data-suspect-holdable]").count() === 3
        && await firstCard.getAttribute("aria-keyshortcuts") === "Shift+Enter"
        && await hp.locator("[data-world-stage] [data-suspect-tag]").count() === 0);
      await roster.locator("[data-dock-handle]").click();
      await dockMode(hp, "closed").waitFor({ timeout: 3500 });
      rec(sc, "TD8C", "참가자 판을 열고 닫는 동안 의심 표시를 보내지 않는다",
        ht.last().me.suspectTo === undefined && await hp.locator('[data-suspect-mode="off"]').count() === 1);
      await openTableDockPane(hp, "people");
      await firstCard.press("Shift+Enter");
      await ht.waitFor((view) => view.me.suspectTo === first.seat, 4000, "의심 딱지 서버 반영");
      rec(sc, "TD8", "참가자 카드의 Shift+Enter 의심 조작을 서버에 반영한다", ht.last().me.suspectTo === first.seat);
      await openRoleCard(hp);
      rec(sc, "TD-NAMES", "무대·참가자 판·채팅의 닉네임 색은 공개 좌석별로 같고 식별용 점이 없다",
        peopleColors.every((color, i) => color !== null && color === worldColors[i])
        && new Set(peopleColors).size === guests.length
        && chatColors.every((color, i) => color === peopleColors[i])
        && await hp.locator(".mv-tag__dot").count() === 0,
        JSON.stringify({ peopleColors, worldColors, chatColors }));
      await closeSheet(hp, "역할 카드");

      const journalOwner = [{ page: hp, tracker: ht }, ...guests].find(({ tracker }) => tracker.last().me.role !== "citizen");
      if (!journalOwner) throw new SetupError("개인 활동 기록이 있는 역할을 찾지 못함");
      const journalPage = journalOwner.page;
      await openRoleCard(journalPage);
      const journalSheet = journalPage.locator('dialog[aria-label="역할 카드"] .mf-sheet--rolecard');
      const roleBox = await journalSheet.boundingBox();
      await selectRoleCardTab(journalPage, "활동 기록");
      const journalBox = await journalSheet.boundingBox();
      rec(sc, "TD-ROLE-SHEET", "빈 개인 활동 기록으로 바꿔도 역할 카드 크기가 같고 공용 기록 탭이 없다",
        !!roleBox && !!journalBox && Math.abs(roleBox.width - journalBox.width) <= 1 && Math.abs(roleBox.height - journalBox.height) <= 1 &&
        await journalSheet.locator(".mf-journal__empty").count() === 1 &&
        await journalSheet.locator('[data-rolecard-tab="records"]').count() === 0);
      await closeSheet(journalPage, "역할 카드");
      await openTableDockPane(hp, "people");
      const secondCard = roster.locator(`[data-table-seat="${second.seat}"]`);
      const mobile = ctx.size.mobile !== false;
      if (mobile) await secondCard.tap();
      else await secondCard.click();
      rec(sc, "TD-HOLD-TAP", "짧게 탭하면 바라보는 사람만 바뀌고 내 딱지는 기존 배지에 남는다",
        await secondCard.getAttribute("aria-pressed") === "true" && ht.last().me.suspectTo === first.seat
        && await firstCard.locator("[data-suspect-mine]").count() === 1);
      let outline;
      await holdCard(hp, secondCard, mobile, async () => {
        outline = await outlineAt(secondCard, [0, 179, 300, 699, 700]);
        await sleep(270);
      });
      rec(sc, "TD-HOLD-OUTLINE", "짧은 탭·밀기 구간에서는 숨기고 180ms부터 나타나 700ms에 테두리를 완성한다",
        outline?.[0]?.shown === false && outline[1]?.shown === false && outline[2]?.shown === true
        && outline[2].remaining > 0 && outline[2].remaining < 100 && outline[3]?.remaining > 0 && outline[4]?.remaining === 0,
        JSON.stringify(outline));
      rec(sc, "TD-HOLD-EARLY", "0.7초 전 손을 떼면 딱지는 움직이지 않는다", ht.last().me.suspectTo === first.seat);
      let reducedOutline;
      await hp.emulateMedia({ reducedMotion: "reduce" });
      try {
        await holdCard(hp, secondCard, mobile, async () => { reducedOutline = await outlineAt(secondCard, [0, 179, 181]); });
      } finally {
        await hp.emulateMedia({ reducedMotion: "no-preference" });
      }
      rec(sc, "TD-HOLD-REDUCED", "모션을 줄여도 180ms 전에는 테두리가 번쩍이지 않는다",
        reducedOutline?.[0]?.shown === false && reducedOutline[1]?.shown === false && reducedOutline[2]?.shown === true,
        JSON.stringify(reducedOutline));
      let waitedForRelease = false;
      await holdCard(hp, secondCard, mobile, async () => {
        await secondCard.locator("[data-suspect-hold]").waitFor({ timeout: 1500 });
        await sleep(790);
        waitedForRelease = ht.last().me.suspectTo === first.seat;
      });
      await ht.waitFor((view) => view.me.suspectTo === second.seat, 4000, "놓은 뒤 딱지 이동");
      await secondCard.locator("[data-suspect-mine]").waitFor({ timeout: 3500 });
      rec(sc, "TD-HOLD-MOVE", "완료 후에도 누르는 중에는 유지되며 손을 떼면 채워진 배지가 다른 카드로 옮겨진다",
        waitedForRelease && await firstCard.locator("[data-suspect-mine]").count() === 0);
      await holdCard(hp, secondCard, mobile, () => sleep(820));
      await ht.waitFor((view) => view.me.suspectTo === undefined, 4000, "같은 카드에서 딱지 해제");
      await secondCard.locator("[data-suspect-mine]").waitFor({ state: "detached", timeout: 3500 });
      rec(sc, "TD-HOLD-CLEAR", "같은 카드에서 다시 길게 누르고 손을 떼면 내 딱지가 사라진다", ht.last().me.suspectTo === undefined);
      await openTableDockPane(hp, "tools");
      await willButton.click();
      await writeSheet(hp, ht, "will", "제 유언을 전해 주세요");
      await openTableDockPane(hp, "chat");
      rec(sc, "TD9", "유언을 서버에 저장하고 도구 사용 뒤 채팅 초안을 이어 쓸 수 있다",
        ht.last().me.will === "제 유언을 전해 주세요" && await input.inputValue() === draft);

      const voteScenario = `${id}/nomination`;
      await skipTo(hp, ht, "verdict");
      await chooseVerdict(hp, true);
      await ht.waitFor((view) => view.phase === "verdict" && view.me.verdictVote === true, 4000, "방장 찬반 서버 반영");
      await skipTo(hp, ht, "nomination");
      await ht.waitFor(({ day, me }) => day?.turn?.order[day.turn.i] === me.seat && day.turn.doneAt === undefined, 12_000, "방장 지목 차례");
      await dockMode(hp, "people").waitFor({ timeout: 3000 });
      const voteTab = hp.locator('[data-dock-tab="people"]');
      const choices = roster.locator("[data-pick]");
      rec(voteScenario, "TD10", "자기 차례에 얼굴판이 열리고 비활성 내 카드와 후보를 표시한다",
        await voteTab.getAttribute("data-dock-vote") !== null && await choices.count() === 3
        && await roster.locator(`[data-table-seat="${game.hostSeat}"][data-table-self]:disabled`).count() === 1
        && await roster.locator(`[data-pick="${game.hostSeat}"]`).count() === 0
        && await first.page.locator("[data-pick]").count() === 0);

      const preview = first.page.locator("[data-dock-peek]").filter({ hasText: messages[1] });
      await preview.waitFor({ timeout: 3500 });
      rec(voteScenario, "TD10b", "남의 지목 차례 대기 중에는 최신 상대 메시지 한 줄만 보여 준다",
        await preview.count() === 1 && await first.page.locator("[data-chat-log]").count() === 0
        && await nicknameColor(preview, second.seat) === peopleColors[1]);
      await preview.click();
      await dockMode(first.page, "chat").waitFor({ timeout: 3500 });
      const guestInput = first.page.locator("[data-chat-input]");
      await guestInput.fill(draft);
      if (ctx.size.mobile !== false) {
        await first.page.evaluate(() => window.__mfVv.set(window.innerHeight - 240, 0));
        await first.page.locator('[data-kb-open="true"]').waitFor({ timeout: 3000 });
        await checkRoomWidth(ctx, `${id}/keyboard`, first.page, GAME_RAILS, ['[data-dock-pane="chat"]']);
      }
      await tapTurnPick(hp, first.seat);
      await ht.waitFor((view) => view.day?.points?.some((point) => point.seat === game.hostSeat && point.target === first.seat),
        4000, "방장 지목 서버 반영");
      await hp.locator('[data-dock-tab="people"][aria-expanded="true"]:not([data-dock-vote])').waitFor({ timeout: 3000 });
      rec(voteScenario, "TD11", "지목이 기록된 뒤 참가자 판은 열린 채 바라보기로 돌아간다",
        await dockMode(hp, "people").count() === 1 && await hp.locator("[data-pick]").count() === 0);
      if (mobile) await voteTab.tap();
      else await voteTab.click();
      await dockMode(hp, "closed").waitFor({ timeout: 3000 });
      rec(voteScenario, "TD11b", "사용자가 참가자 탭을 다시 누르면 판이 닫힌다",
        await voteTab.getAttribute("aria-expanded") === "false");

      await first.tracker.waitFor(({ day, me }) => day?.turn?.order[day.turn.i] === me.seat && day.turn.doneAt === undefined,
        5000, "다음 사람 지목 차례");
      await first.page.locator('[data-dock-tab="people"][data-dock-vote]').waitFor({ timeout: 3500 });
      const typing = await guestInput.evaluate((el) => document.activeElement === el && el.value === "쓰던 채팅은 남아요");
      rec(voteScenario, "TD12", "입력 중 차례가 와도 채팅 초점과 초안을 유지하고 지목 탭을 알린다",
        typing && await dockMode(first.page, "chat").count() === 1);
      const guestVote = first.page.locator('[data-dock-tab="people"][data-dock-vote]');
      if (ctx.size.mobile === false) await guestVote.click();
      else await guestVote.tap();
      await dockMode(first.page, "people").waitFor({ timeout: 3000 });
      await openTableDockPane(second.page, "people");
      await tapTurnPick(first.page, game.hostSeat);
      await first.tracker.waitFor((view) => view.day?.points?.some((point) => point.seat === first.seat && point.target === game.hostSeat),
        4000, "다음 사람 지목 서버 반영");
      rec(voteScenario, "TD13", "입력 중 지목 탭을 한 번 누르면 얼굴판이 열려 대상을 고를 수 있다", true);

      const secondVote = second.page.locator('[data-dock-tab="people"][data-dock-pending]');
      await secondVote.waitFor({ timeout: 4000 });
      const viewed = second.page.locator(`[data-table-seat="${first.seat}"]`);
      await viewed.click({ timeout: 2500 });
      rec(voteScenario, "TD14", "얼굴판을 보는 중 내 차례가 와도 바라보기 터치가 표로 제출되지 않는다",
        await viewed.getAttribute("aria-pressed") === "true"
        && await second.page.locator("[data-pick]").count() === 0
        && !second.tracker.last().day?.points?.some((point) => point.seat === second.seat));
      await tapTurnPick(second.page, game.hostSeat);
      await second.tracker.waitFor((view) => view.day?.points?.some((point) => point.seat === second.seat && point.target === game.hostSeat),
        4000, "바라보기 뒤 내 표 반영");
      rec(voteScenario, "TD15", "열려 있는 참가자 탭의 지목을 누른 뒤 얼굴을 골라 표를 보낸다", true);
    } finally {
      await closeGame(game);
    }
  };
}
