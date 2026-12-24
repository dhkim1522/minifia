// 12-12: 소리가 와이어·서버에 닿지 않음을 고정한다 (LS-9, T-12-47).
// (가) 서버(shared·worker)는 소리를 모른다 (나) 클라이언트 메시지에는 게임 동작만 들어간다
// (다) src/audio 는 네트워크 API 를 쓰지 않는다 (라) docs/audio.md 레시피 지도가 소리 id 58개를 모두 담는다.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ClientMessageSchema } from "../../shared/schemas";
import { BED_IDS, SFX_IDS, SOUND_IDS } from "../../src/audio/recipes";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

function trackedFiles(...dirs: string[]): string[] {
  return execFileSync("git", ["ls-files", "--", ...dirs], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter((p) => /\.(ts|tsx)$/.test(p));
}

/** 게임 동작 메시지의 허용 목록. 소리가 새 메시지를 만들지 않았음을 검사한다. */
const CLIENT_MESSAGE_KINDS = [
  "animalPick",
  "answer", // 23-06: 키워드 답(소리와 무관한 새 메시지)
  "badge",
  "chat",
  "dress",
  "emote",
  "endDiscussion",
  "expel", // 내보내기 투표(결정 0135)
  "hello",
  "kick",
  "leave",
  "mapPick",
  "move",
  "guess", // 밤 의심·탈락자 예측(결정 0131)
  "nightDone",
  "note",
  "phaseSkip",
  "pick",
  "ping",
  "point",
  "ready",
  "report", // 신고(결정 0135)
  "rematch",
  "roleReady",
  "start",
  "suspect", // 24-01: 의심 포스트잇(소리와 무관한 새 메시지)
  "testBotVote",
  "testBots",
  "testReset",
  "testRole",
  "testSkip",
  "toLobby", // 방장이 결과를 닫는다(결정 0132)
  "typing",
  "verdict",
  "whisper",
  "will",
];

describe("소리 프로토콜 불변 (LS-9)", () => {
  it("(가) shared/ 와 worker/ 소스에 소리·오디오 개념이 없다 — 서버는 소리를 모른다", () => {
    const files = trackedFiles("shared", "worker");
    expect(files.length).toBeGreaterThan(20); // git ls-files 가 실제로 돌았는지
    const hits: string[] = [];
    for (const f of files) {
      const text = readFileSync(`${ROOT}${f}`, "utf8");
      text.split("\n").forEach((line, i) => {
        if (/\b(sound|audio)/i.test(line)) hits.push(`${f}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it("(나) 클라이언트 메시지 종류가 게임 동작의 허용 목록과 일치한다", () => {
    const kinds = ClientMessageSchema.options.map((o) => (o.shape.t as unknown as { value: string }).value).sort();
    expect(kinds).toEqual([...CLIENT_MESSAGE_KINDS].sort());
    expect(kinds.some((k) => /sound|audio|mute/i.test(k))).toBe(false);
  });

  it("(다) src/audio 소스에 네트워크 API 사용이 없다", () => {
    const files = trackedFiles("src/audio");
    expect(files.length).toBeGreaterThan(8);
    const hits: string[] = [];
    for (const f of files) {
      const text = readFileSync(`${ROOT}${f}`, "utf8");
      for (const name of ["fetch", "WebSocket", "XMLHttpRequest", "sendBeacon", "EventSource"]) {
        if (new RegExp(`\\b${name}\\b`).test(text)) hits.push(`${f}: ${name}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("(라) docs/audio.md 레시피 지도가 소리 id 58개를 모두 담는다", () => {
    expect(SOUND_IDS).toHaveLength(58);
    expect(BED_IDS).toHaveLength(7);
    expect(SFX_IDS).toHaveLength(51);
    const doc = readFileSync(`${ROOT}docs/audio.md`, "utf8");
    const missing = SOUND_IDS.filter((id) => !doc.includes(`\`${id}\``));
    expect(missing).toEqual([]);
  });
});
