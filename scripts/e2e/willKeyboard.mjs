import { installFakeViewport, keyboardMovesInOneDirection, openTableDockPane, sampleKeyboardMotion } from "./browser.mjs";

const sheet = '[data-will-sheet="will"]';
const text = "키보드 검수 유언";

export function makeWillKeyboardFlow({ openGame, closeGame, recorder }) {
  return async function willKeyboardFlow(ctx) {
    const record = recorder(ctx);
    const loss = Math.min(336, ctx.size.h - 150);
    const steps = Array.from({ length: 9 }, (_, index) => Math.round(index * loss / 8));
    for (const [phase, role] of [["discussion", "citizen"], ["night", "mafia"]]) {
      const scope = `will-keyboard/${phase}`;
      const game = await openGame(ctx, "will-keyboard", {
        to: phase, role, vote: { exec: "no", pick: "other" }, hostInitScripts: [installFakeViewport],
      });
      const { hp, ht } = game;
      try {
        await openTableDockPane(hp, "tools");
        await hp.locator("[data-will-button]:visible").first().click({ timeout: 4000 });
        const input = hp.locator(`${sheet} textarea`);
        await input.fill(text);
        const opening = await sampleKeyboardMotion(hp, sheet, steps);
        record(scope, "WK1", "키보드가 올라오는 동안 유언 창이 아래로 되돌아가지 않는다",
          keyboardMovesInOneDirection(opening, -1), JSON.stringify(opening));
        const fits = await hp.locator(sheet).evaluate((element) => {
          const visibleBottom = window.visualViewport.height;
          return ["textarea", "[data-will-save]"].every((selector) => {
            const control = element.querySelector(selector);
            const rect = control.getBoundingClientRect();
            return rect.top >= 0 && rect.bottom <= visibleBottom + 1
              && control.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
          });
        });
        record(scope, "WK2", "글칸과 저장 버튼 모두 키보드 위에서 누를 수 있다", fits);
        const closing = await sampleKeyboardMotion(hp, sheet, steps.toReversed());
        record(scope, "WK3", "키보드를 내려도 유언 창이 튀지 않고 초안과 위치가 돌아온다",
          keyboardMovesInOneDirection(closing, 1) && Math.abs(closing.at(-1) - opening[0]) <= 1
          && await input.inputValue() === text, JSON.stringify(closing));
        await sampleKeyboardMotion(hp, sheet, [loss]);
        await hp.locator(`${sheet} [data-will-save]`).click();
        await ht.waitFor((view) => view.me.will === text, 4000, "키보드 위에서 유언 저장");
        record(scope, "WK4", "키보드가 올라온 상태에서 유언을 저장한다", true);
      } finally {
        await closeGame(game);
      }
    }
  };
}
