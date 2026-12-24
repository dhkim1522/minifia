import { describe, expect, it } from "vitest";
import { externalBrowserUrl } from "../../src/net/inApp";

const HREF = "https://example.test/r/1234";

describe("externalBrowserUrl (결정 0133)", () => {
  it("카카오톡 안에서는 바깥 브라우저로 여는 주소를 준다", () => {
    expect(externalBrowserUrl("Mozilla/5.0 (iPhone) KAKAOTALK 25.1.0", HREF)).toBe(`kakaotalk://web/openExternal?url=${encodeURIComponent(HREF)}`);
  });
  it("라인 안에서는 외부 브라우저 표시를 붙인다", () => {
    expect(externalBrowserUrl("Mozilla/5.0 Safari Line/14.0.0", HREF)).toBe(`${HREF}?openExternalBrowser=1`);
  });
  it("보통 브라우저와 여는 방법을 모르는 앱에서는 null 이다", () => {
    for (const ua of ["Mozilla/5.0 Chrome/140.0 Mobile Safari/537.36", "Mozilla/5.0 Instagram 300.0", "Mozilla/5.0 Baseline/1"]) expect(externalBrowserUrl(ua, HREF)).toBeNull();
  });
});
