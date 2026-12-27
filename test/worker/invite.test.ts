import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import worker from "../../worker/index";

const HTML = '<head><meta property="og:title" content="미니피아" /><meta property="og:description" content="소개" /><meta property="og:image" content="/og.png" /></head>';
const open = async (path: string) => {
  const ASSETS = { fetch: async () => new Response(HTML, { headers: { "content-type": "text/html; charset=utf-8", "x-frame": "kept" } }) };
  const res = await worker.fetch!(new Request(`http://x${path}`) as never, { ...env, ASSETS } as unknown as Env);
  return { res, html: await res.text() };
};

describe("초대 주소 미리보기", () => {
  it("방 번호를 제목에 넣고 나머지 화면과 머리말은 그대로 준다", async () => {
    const { res, html } = await open("/r/581044");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-frame")).toBe("kept");
    expect(html).toContain('property="og:title" content="마피아 방에 초대받았어요 · 방 581044"');
    expect(html).toContain('property="og:description" content="누르면 바로 들어갈 수 있어요. 설치하지 않아도 돼요."');
    expect(html).toContain('content="/og.png"');
  });

  it("방 번호가 아닌 주소는 원래 화면을 그대로 준다", async () => {
    for (const path of ["/r/12ab", "/r/", "/r/581044/x", "/r/%22%3E%3Cscript%3E"]) expect((await open(path)).html).toBe(HTML);
  });
});
