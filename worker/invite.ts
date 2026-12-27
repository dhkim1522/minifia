// 초대 주소(/r/방번호)를 메신저에 붙였을 때 보이는 제목과 설명(결정 0137).
// 주소에 적힌 번호만 옮긴다. 방이 있는지, 누가 있는지는 보지 않는다.
import { isRoomCode } from "../shared/roomCode";

export function inviteCode(pathname: string): string | null {
  const code = /^\/r\/([^/]+)\/?$/.exec(pathname)?.[1];
  return code !== undefined && isRoomCode(code) ? code : null;
}

export function withInvitePreview(page: Response, code: string): Response {
  if (!(page.headers.get("content-type") ?? "").includes("text/html")) return page;
  const write = (content: string) => ({ element: (tag: Element) => void tag.setAttribute("content", content) });
  return new HTMLRewriter()
    .on('meta[property="og:title"]', write(`마피아 방에 초대받았어요 · 방 ${code}`))
    .on('meta[property="og:description"]', write("누르면 바로 들어갈 수 있어요. 설치하지 않아도 돼요."))
    .transform(page);
}
