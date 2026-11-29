import { installFakeViewport } from "./browser.mjs";

const matchesSize = (a, b) => Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;

function readEntry(page, inputSelector, buttonSelector) {
  return page.evaluate(({ inputSelector, buttonSelector }) => {
    const rect = (selector) => {
      const { width, height, top, bottom } = document.querySelector(selector).getBoundingClientRect();
      return { width, height, top, bottom };
    };
    return {
      art: rect(".mf-entry-scene .mf-backdrop__art"),
      heading: rect(".mf-entry__head"),
      input: rect(inputSelector),
      button: rect(buttonSelector),
      visible: window.visualViewport.height + window.visualViewport.offsetTop,
    };
  }, { inputSelector, buttonSelector });
}

async function setKeyboard(page, height) {
  await page.evaluate(async (height) => {
    window.__mfVv.set(height, 0);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, height);
}

export function makeEntryKeyboardFlow({ createTestRoom, recorder }) {
  return async function entryKeyboardFlow(ctx) {
    const room = await createTestRoom(ctx.origin, "입장검수");
    ctx.secrets.push(room.token);
    const openContext = () => ctx.browser.newContext({
      viewport: { width: ctx.size.w, height: ctx.size.h },
      isMobile: true, hasTouch: true, locale: "ko-KR",
    });
    const context = await openContext();
    const record = recorder(ctx);
    const visibleHeight = Math.max(220, ctx.size.h - 336);
    const reopen = async (page, selector, changesLayout = false) => {
      await page.locator(selector).focus();
      if (changesLayout) await page.setViewportSize({ width: ctx.size.w, height: visibleHeight });
      await setKeyboard(page, visibleHeight);
    };
    try {
      await context.addInitScript(installFakeViewport);
      const page = await context.newPage();
      const check = async (page, name, inputSelector, buttonSelector, text, changesLayout) => {
        const input = page.locator(inputSelector);
        await input.fill(text);
        await page.evaluate(() => document.fonts.ready);
        const closed = await readEntry(page, inputSelector, buttonSelector);
        if (changesLayout) await page.setViewportSize({ width: ctx.size.w, height: visibleHeight });
        await setKeyboard(page, visibleHeight);
        const open = await readEntry(page, inputSelector, buttonSelector);
        const scope = `entry-keyboard/${name}`;
        record(scope, "EK1", "입력칸·버튼·배경·제목의 크기가 유지된다",
          matchesSize(closed.input, open.input) && matchesSize(closed.button, open.button)
          && matchesSize(closed.art, open.art) && matchesSize(closed.heading, open.heading),
          JSON.stringify({ closed, open }));
        record(scope, "EK2", "입력칸과 제출 버튼이 키보드 위에 있다",
          [open.input, open.button].every((rect) => rect.top >= 0 && rect.bottom <= open.visible + 1),
          JSON.stringify(open));
        await input.blur();
        if (changesLayout) await page.setViewportSize({ width: ctx.size.w, height: ctx.size.h });
        await setKeyboard(page, ctx.size.h);
        const restored = await readEntry(page, inputSelector, buttonSelector);
        record(scope, "EK3", "키보드를 닫으면 위치가 돌아오고 입력값이 남는다",
          Math.abs(restored.input.bottom - closed.input.bottom) < 1
          && matchesSize(restored.art, closed.art) && await input.inputValue() === text,
          JSON.stringify({ closed, restored }));
      };

      await page.goto(`${ctx.origin}/`, { waitUntil: "domcontentloaded" });
      await check(page, "code", ".mf-home input", ".mf-home button[type=submit]", room.code, true);
      await reopen(page, ".mf-home input", true);
      await page.getByRole("button", { name: "참가", exact: true }).click();
      await page.locator(".mf-dialog--open input").waitFor();
      const dialogHeight = () => page.locator(".mf-dialog--writing").evaluate((dialog) => dialog.offsetHeight);
      record("entry-keyboard/nickname-sheet", "EK5", "키보드가 열린 채 닉네임 시트로 바뀌어도 화면 높이를 유지한다",
        Math.abs(await dialogHeight() - ctx.size.h) < 1, `시트 화면 높이 ${await dialogHeight()}`);
      await page.setViewportSize({ width: ctx.size.w, height: ctx.size.h });
      await setKeyboard(page, ctx.size.h);
      await page.locator(".mf-dialog--open .mf-sheet").evaluate(async (sheet) => {
        await Promise.all(sheet.getAnimations().map((animation) => animation.finished));
      });
      await check(page, "nickname-sheet", ".mf-dialog input", ".mf-dialog button[type=submit]", "시트참가", true);
      await reopen(page, ".mf-dialog input", true);
      await page.getByRole("button", { name: "참가하기", exact: true }).click();
      await page.locator(".mf-lobby").waitFor();
      record("entry-keyboard/nickname-sheet", "EK4", "작성한 닉네임으로 방에 참가한다", true);
      const roomHeight = await page.locator(".mf-room").evaluate((room) => room.offsetHeight);
      record("entry-keyboard/lobby", "EK6", "키보드가 열린 채 참가해도 새 게임방은 원래 높이로 그려진다",
        Math.abs(roomHeight - ctx.size.h) < 1, `게임방 높이 ${roomHeight}`);

      const guestContext = await openContext();
      try {
        await guestContext.addInitScript(installFakeViewport);
        const guest = await guestContext.newPage();
        await guest.goto(`${ctx.origin}/r/${room.code}`, { waitUntil: "domcontentloaded" });
        await check(guest, "invite", ".mf-join input", ".mf-join button[type=submit]", "초대참가", false);
        await reopen(guest, ".mf-join input", true);
        await guest.getByRole("button", { name: "참가하기", exact: true }).click();
        await guest.locator(".mf-lobby").waitFor();
        record("entry-keyboard/invite", "EK4", "작성한 닉네임으로 초대를 따라 방에 참가한다", true);
        const roomHeight = await guest.locator(".mf-room").evaluate((room) => room.offsetHeight);
        record("entry-keyboard/invite", "EK6", "키보드가 열린 채 초대로 참가해도 게임방 높이를 유지한다",
          Math.abs(roomHeight - ctx.size.h) < 1, `게임방 높이 ${roomHeight}`);
      } finally {
        await guestContext.close();
      }
    } finally {
      await context.close();
    }
  };
}
