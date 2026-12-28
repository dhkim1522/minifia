// 공통 디자인(결정 0141, docs/ui-guide.md)이 화면마다 다시 흩어지지 않게 소스 문자열로 고정한다.
// 새 버튼은 Button·Choice·Switch 를 쓰고, 색은 design/tokens.json 에서 가져온다. 줄어든 수는 아래 표도 함께 줄인다.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));
const files = (readdirSync(SRC, { recursive: true }) as string[]).map((f) => f.replaceAll("\\", "/")).sort();
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "");
const read = (f: string): string => strip(readFileSync(SRC + f, "utf8"));

function counts(ext: string, pattern: RegExp, skip: string[] = []): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of files) {
    if (!f.endsWith(ext) || skip.includes(f)) continue;
    const n = read(f).match(pattern)?.length ?? 0;
    if (n > 0) out[f] = n;
  }
  return out;
}

describe("공통 디자인 가드", () => {
  it("<button> 을 직접 쓰는 곳은 공통 부품과 화면 속 물건뿐이다", () => {
    expect(counts(".tsx", /<button\b/g)).toEqual({
      "components/Button.tsx": 1,
      "components/Choice.tsx": 1,
      "components/Switch.tsx": 1,
      "components/TestTools.tsx": 1, // 개발용 [테스트]
      "components/WorldStage.tsx": 2, // 이름표 지목·내보내기
      "components/GameDock.tsx": 2, // 도크 손잡이·최근 메시지 줄
      "components/v2/ChatPanel.tsx": 2, // 채팅 기록 펼치기·새 글 알약
    });
  });

  it("CSS 에 직접 적은 색은 편지·종이·이름표·섬광처럼 정해 둔 곳에서 늘지 않는다", () => {
    expect(counts(".css", /#[0-9a-f]{3,8}\b(?![^{};]*\{)/gi, ["styles/tokens.css"])).toEqual({
      "styles/answer-presentation.css": 4,
      "styles/day-moment.css": 5,
      "styles/game-dock.css": 3,
      "styles/keyword-review.css": 10,
      "styles/letter.css": 9,
      "styles/world.css": 8,
    });
  });

  it("점선 테두리는 개발용 버튼과 종이·이름표·배지에만 있다", () => {
    expect(counts(".css", /\bdashed\b/g)).toEqual({ "styles/rolecard.css": 1, "styles/testtools.css": 1, "styles/v2.css": 2 });
  });

  it("누르는 부품은 자간을 직접 벌리지 않는다(글자가 왼쪽으로 치우친다)", () => {
    const bad: string[] = [];
    for (const f of files.filter((x) => x.endsWith(".css"))) {
      for (const [, sel = "", body = ""] of read(f).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (/(mf-btn|mf-choice|mf-link|__btn)/.test(sel) && /letter-spacing:(?!\s*(0\s*(;|$)|normal|-))/.test(body)) bad.push(`${f} ${sel.trim()}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
