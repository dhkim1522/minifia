import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createRoomState, type Player, type RoomState } from "../../shared/game/room";
import { buildView } from "../../shared/game/view";
import { expelViewOf, voteExpel } from "../../shared/game/expel";
import { validateNickname } from "../../shared/nickname";
import { isRude, softenText } from "../../shared/rude";

// 공개 준비(결정 0135)의 순수 규칙: 내보내기 투표, 거친 말, 정적 파일.

function game(n: number, edit: (i: number) => object = () => ({})): RoomState {
  const base = createRoomState({ code: "482175", hostId: "p0", hostToken: "token-host-0123456789", hostNickname: "가", now: 1000 });
  if (!base.ok) throw new Error("expected ok");
  const players = Array.from({ length: n }, (_, i) => ({ ...base.state.players[0]!, id: `p${i}`, token: `token-${i}`, nickname: `이름${i}`, seat: i, joinSeq: i, connected: true, ...edit(i) }) as Player);
  return { ...base.state, phase: "discussion", players };
}
const vote = (s: RoomState, from: number, to: number, on = true) => {
  const r = voteExpel(s, `p${from}`, to, on);
  if (!r.ok) throw new Error(r.error);
  return r;
};

describe("내보내기 투표", () => {
  it("대상을 뺀 접속자의 과반이 누르면 통과한다", () => {
    const one = vote(game(5), 0, 4);
    const two = vote(one.state, 1, 4);
    expect([one.passed, two.passed]).toEqual([false, false]);
    expect(vote(two.state, 2, 4)).toMatchObject({ passed: true, targetId: "p4" });
  });

  it("같은 표를 두 번 눌러도 하나이고 거두면 사라진다", () => {
    const one = vote(game(5), 0, 4);
    const again = vote(one.state, 0, 4);
    expect(again.state).toBe(one.state);
    const off = vote(again.state, 0, 4, false);
    expect(expelViewOf(off.state, off.state.players[1]!)).toBeUndefined();
  });

  it("혼자서는 내보낼 수 없고, 봇과 끊긴 사람은 세지 않는다", () => {
    const withBots = game(5, (i) => (i >= 2 ? { isBot: true } : {}));
    expect(voteExpel(withBots, "p0", 1, true)).toEqual({ ok: false, error: "CANNOT_KICK" });
    const away = game(5, (i) => (i === 3 ? { connected: false } : {}));
    expect(expelViewOf(vote(away, 0, 4).state, away.players[1]!)).toEqual([{ seat: 4, n: 1, need: 2 }]);
  });

  it("봇·자기 자신·빈 자리는 고를 수 없고 대기실에서는 투표하지 않는다", () => {
    const s = game(5, (i) => (i === 4 ? { isBot: true } : {}));
    for (const seat of [4, 0, 7]) expect(voteExpel(s, "p0", seat, true)).toEqual({ ok: false, error: "BAD_MESSAGE" });
    expect(voteExpel({ ...s, phase: "lobby" }, "p0", 1, true)).toEqual({ ok: false, error: "WRONG_PHASE" });
  });

  it("대상의 화면에는 투표가 실리지 않고, 다른 사람에게도 누가 눌렀는지는 없다", () => {
    const s = vote(vote(game(6), 0, 4).state, 1, 4).state;
    expect(JSON.stringify(buildView(s, "p4", 5000))).not.toContain("expel");
    expect(buildView(s, "p0", 5000).me.expel).toEqual([{ seat: 4, n: 2, need: 3, mine: true }]);
    expect(buildView(s, "p2", 5000).me.expel).toEqual([{ seat: 4, n: 2, need: 3 }]);
  });
});

describe("거친 말", () => {
  it("글자 수만큼 가리고, 사이에 끼운 기호도 본다", () => {
    expect(softenText("야 병신아")).toBe("야 ○○아");
    expect(isRude("시1발")).toBe(true);
    expect(isRude("FUCK")).toBe(true);
  });

  it.each(["다시 발표해", "다시발표", "시발점", "글씨바꿔", "아저씨바로", "너 죽여야 돼", "처형하자", "마피아 죽어"])("'%s' 는 그대로다", (text) => {
    expect(softenText(text)).toBe(text);
  });

  it("거친 이름은 받지 않는다", () => {
    expect(validateNickname("병신")).toMatchObject({ ok: false });
    expect(validateNickname("시발점")).toMatchObject({ ok: true });
  });
});

describe("정적 파일", () => {
  const text = (path: string) => readFileSync(path, "utf8");

  it("설치 정보의 아이콘이 모두 있고 첫 문서가 가리킨다", () => {
    const manifest = JSON.parse(text("public/manifest.webmanifest")) as { icons: { src: string }[] };
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) expect(readFileSync(`public${icon.src.split("?")[0]}`).length).toBeGreaterThan(0);
    expect(text("index.html")).toContain('rel="manifest"');
  });

  it("개인정보 안내의 신고·판 수 보관 기간이 서버 값과 같다", () => {
    const days = /REPORT_KEEP_MS = (\d+) \* 24 \* 60 \* 60_000/.exec(text("worker/reports.ts"))?.[1];
    expect(days).toBeDefined();
    expect(text("public/privacy.html")).toContain(`${days}일 동안 보관`);
    const playerDays = /PLAYER_KEEP_MS = (\d+) \* 24 \* 60 \* 60_000/.exec(text("worker/players.ts"))?.[1];
    expect(playerDays).toBeDefined();
    expect(text("public/privacy.html")).toContain(`${playerDays}일이 지나면 지웁니다`);
  });

  it("보안 헤더가 모든 주소에 걸리고 다른 사이트 안에 넣을 수 없다", () => {
    const headers = text("public/_headers");
    expect(headers).toMatch(/^\/\*\n {2}Content-Security-Policy: /m);
    expect(headers).toContain("frame-ancestors 'none'");
    expect(headers).not.toContain("unsafe-eval");
  });
});
