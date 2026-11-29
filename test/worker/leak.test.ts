// 실제 소켓 프레임과 HTTP 응답 전수 누출 검사(ROLE-02): 6명 한 판(lobby → 두 밤·두 아침)을 실제 행동·자유 채팅(all·mafia·ghost)·입력 중으로 workerd 에서 돌리며 받은 모든 것을 모아 본다.
import { env, exports } from "cloudflare:workers";
import { runDurableObjectAlarm } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { HOST_GRACE_MS, LOBBY_PRUNE_MS } from "../../shared/game/continuity";
import { RULES, politicsOn } from "../../shared/game/ruleset";
import type { Ruleset } from "../../shared/game/ruleset";
import type { RoleId, RoomView, ServerMessage } from "../../shared/protocol";
import {
  actorsOf,
  advanceTo,
  advanceToKeep,
  chatMsg,
  closePhase,
  openDiscussionSkip,
  collect,
  connect,
  forceDue,
  editRoom,
  framesOf,
  ghostsOf,
  hello,
  lastViewOf,
  mapPlayers,
  mark,
  nextFrame,
  phaseKeyOf,
  pause,
  pickAs,
  pointAll,
  resetChatRates,
  runoffAll,
  seat,
  send,
  settle,
  startedGame,
  storedRoom,
  showdownAll,
  summary,
  threeAliveGame,
  verdictAll,
  withRole,
} from "./helpers";
import type { Actor as SeatedActor, Game, TestSocket } from "./helpers";
import { RICH_EXTRA, RICH_TEXT, chatKeysOf, endedGame4, helloForLog, readyUp, richEndedGame6, toEndedByMafia, until, useLegacyResultDeadline } from "./helpers";

const GAME_RULES = RULES;

interface Player {
  nickname: string;
  token: string;
  sock: TestSocket;
}

/** 역할 공개 뒤 마지막 view 에서 읽은 seat·역할을 붙인 사람(스크립트는 전지적이다). */
interface Actor extends Player {
  seat: number;
  role: RoleId;
}

interface Recorded {
  /** 이 응답을 받을 권리가 있는 사람의 토큰(없으면 비인증 응답이라 토큰이 하나도 있으면 안 된다). */
  owner: string | null;
  body: string;
}

const FORBIDDEN_KEYS = ["token", "id", "playerId", "connId", "nicknameKey", "joinSeq", "hostId"];

/** JSON 을 걸어 내려가며 (경로, 키) 를 모두 모은다. */
function keyPaths(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((v) => keyPaths(v, `${path}[]`));
  if (value !== null && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => [
      `${path}.${k}`,
      ...keyPaths(v, `${path}.${k}`),
    ]);
  }
  return [];
}

let pingCounter = 0;
/** 그 소켓에 ping 을 보내 pong 이 올 때까지 기다린다 — 소켓마다 보낸 순서대로 전달되므로 앞서 보낸 행동이 처리·전송된 뒤다. */
async function flush(sock: TestSocket): Promise<void> {
  pingCounter += 1;
  const c = pingCounter;
  send(sock, { t: "ping", c });
  await nextFrame(sock, (m) => m.t === "pong" && m.c === c);
}

/** JSON 을 걸어 내려가며 (경로, 문자열 값) 을 모은다. 배열 칸은 [] 로 접는다. */
function stringPaths(value: unknown, path = ""): Array<[string, string]> {
  if (Array.isArray(value)) return value.flatMap((v) => stringPaths(v, `${path}[]`));
  if (value !== null && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => stringPaths(v, `${path}.${k}`));
  }
  return typeof value === "string" ? [[path, value]] : [];
}

const ROLE_WORDS = new Set(["mafia", "police", "doctor", "citizen", "none"]);
/** 살아 있는 소켓이 역할 값 문자열을 받아도 되는 경로. 탈락 뒤에는 여기에 관전 직업 경로가 더해진다(결정 0021). */
const ROLE_PATHS_ALIVE = [
  ".view.me.role",
  ".view.day.roles[]",
  ".view.me.chat",
  // 결정 0066-1, 공개 주장 값 — 증명은 badge.test.ts L18(실제 역할만 다른 두 판의 열이 같다). 허용 경로는 이 하나뿐이고,
  // 6명 한 판 전수 검사는 이 경로의 값이 항상 방금 보낸 주장 대본의 값(실제 역할이 아니다)임을 단언한다.
  // 기본판(결정 0072)에서는 이 경로가 꺼져 있어 허용하지 않는다 — 켜져 있을 때만 목록에 든다(허용 경로를 넓히지 않고 좁힌다, T-13-14).
  ...(GAME_RULES.badge ? [".view.players[].badge"] : []),
  // 결정 D-6, 공개 의상 값 — 증명은 dress.test.ts L25(역할 배정만 다른 두 판의 look 열이 같다). 의상 id 에도 직업 이름과 같은 단어(mafia·police·doctor)가 있다.
  // 6명 한 판 전수 검사는 이 경로의 값이 항상 로비에서 방금 보낸 의상 대본의 값(실제 역할이 아니다)임을 단언한다.
  ".view.players[].look",
];
/**
 * 서버 전용 키: 어떤 프레임의 어떤 경로에도 없어야 한다. stats 는 판 통계 카운터(11-01, 결정 D-6, L35)다. 주장 차례(결정 0027-3)와 4페이즈 투표·종료(결정 0036-12)·순차 지목 차례(pickTurn, 결정 0063-1)의 서버 상태.
 * winner·execution 은 같은 이름의 view 키(result.winner·day.execution)가 있어 넣지 않고, 경로·단계로 검사한다.
 */
const SERVER_ONLY_KEYS = ["claimPick", "claimOrder", "claimIdx", "claimStart", "execVote", "candidateVote", "verdict", "nightLog", "lastExecPhrase", "nominate", "verdictVote", "endVote", "nightNote", "pickTurn", "runoffVote", "showdownPick", "stats", "badgeLog", "whispers", "disconnectedAt", "left", "errandPlaces", "errandDone", "errandNear", "errandSeen", "errandTickAt", "nightPick", "errandFake", "keywordProbed", "answerSubmits", "answerDraft", "earlyFrom", "startedAt", "gameId", "notes", "barChairs"]; // (24-01: notes 는 의심 포스트잇 보관 — 서버 전용 이름. view 는 day.suspects·day.suspectLog·me.suspectTo 라는 다른 이름으로만 싣는다. 세 공개 경로는 SERVER_ONLY_KEYS 이름과 겹치지 않아 ALLOWED_WIRE_PATHS 에 넣지 않는다.) (23-10: startedAt·gameId 는 D1 판 기록의 시작 시각·판 id — 서버 전용, 어떤 view·프레임에도 이름이 없다. D-16.) (23-08: earlyFrom 은 조기 진행이 줄이기 전의 원래 마감 — 서버 전용, 찬반 번복 연장의 상한. D-11.) (23-06: keywordProbed·answerSubmits·answerDraft 는 키워드 답의 서버 전용 이름 — view 는 me.answer·day.keyword.answers 라는 다른 이름으로만 싣는다. RoomState.keyword 는 view 키 day.keyword·me.keyword 와 이름이 같아 여기 넣지 않고 값 검사(keywordLeak.test.ts ①)로 지킨다, RESEARCH P2.) (22-04: 원인 흐름의 서버 전용 이름 errandCut·skipVote·sceneSeen·touched·footprints·windowLit 은 키째 지웠다.) errandPlaces·errandDone·errandNear·errandSeen·errandTickAt·nightPick(15-06, T-15-25): 심부름·밤 선택의 서버 전용 이름 — view 는 me.errand·me.record·me.pick 이라는 다른 이름으로만 본인에게 싣는다. disconnectedAt·left(11-04): 방 연속성 서버 전용 기록 (L43). badgeLog·whispers(11-03): 결과 공개 줄은 v·to 같은 다른 이름을 쓴다 — 서버 전용 이름은 어떤 프레임에도 키로 없다 (L35)
/**
 * 서버 전용 이름과 같은 공개 와이어 필드의 경로(08-11, 결정 0060-3·4) — 이 경로만 SERVER_ONLY_KEYS 검사에서 빼고 이유를 단다. 목록은 줄이지 않고, 새 경로는 받을 권리 조건이 있을 때만 더한다.
 *  - .view.me.verdictVote: 그 소켓 본인이 던진 찬반 값(변론자·유령·던지지 않은 사람에게는 키 자체가 없다). 남의 값은 어떤 경로로도 가지 않는다.
 *  - .view.day.execution.will(22-12, Pattern 6): 처형 순간 모두에게 공개되는 처형자의 유언 글. 처형 단계에서만, 비어 있지 않을 때만, 모든 소켓에 같은 값이고 역할과 무관하다(유언 공개 카드). 서버 전용 이름 목록에는 없지만 새 공개 경로라 이유와 함께 둔다.
 * 22-12 에서 .view.day.verdict({yes,no,passed}) 예외가 사라졌다 — 찬반 결과 수는 처형 단계에 싣지 않는다(D-14).
 */
const ALLOWED_WIRE_PATHS: ReadonlySet<string> = new Set([".view.me.verdictVote", ".view.day.execution.will"]);
/**
 * 키워드(23페이즈, 결정 0089)가 와이어에 더한 공개 경로 전부(23-06, D-06·D-14·D-20). 시험 setup 이 키워드 기능을 꺼 두어 이 파일의 한 판 전수 검사에는 나오지 않고, 켠 판의 전수는 keywordLeak.test.ts 가 맡는다.
 * 넓히려면 받을 권리를 이 주석에 적고 아래 "키워드 공개 경로 고정" 시험의 기대 목록을 같이 고친다. SERVER_ONLY_KEYS 의 키워드 이름(keywordProbed·answerSubmits·answerDraft)은 이 목록에 들 수 없다.
 *  - .view.me.keyword: keyword 단계, 산 시민 편(경찰·의사·시민) 본인에게만 — 마피아·탈락자·다른 단계에는 키 자체가 없다(D-06).
 *  - .view.me.answer(.text/.final/.keywordBlocked): keyword 단계, 산 본인의 글·확정 여부. 금지 초안 안내는 제시어를 아는 작성자에게만 간다.
 *  - .view.day.keyword(.genre/.answer/.answers/.presentation): 모든 소켓에 같은 모양. 발표는 현재 한 줄만, 제시어와 답 목록은 최종 발표가 끝난 뒤 공개한다.
 */
const KEYWORD_WIRE_PATHS: readonly string[] = [
  ".view.me.keyword",
  ".view.me.answer",
  ".view.me.answer.text",
  ".view.me.answer.final",
  ".view.me.answer.keywordBlocked",
  ".view.day.keyword",
  ".view.day.keyword.genre",
  ".view.day.keyword.answer",
  ".view.day.keyword.answers",
  ".view.day.keyword.answers[].order",
  ".view.day.keyword.answers[].seat",
  ".view.day.keyword.answers[].text",
  ".view.day.keyword.presentation",
  ".view.day.keyword.presentation.order",
  ".view.day.keyword.presentation.total",
  ".view.day.keyword.presentation.seat",
  ".view.day.keyword.presentation.text",
];
/**
 * 동점 결선(결정 0066-4)의 공개 경로 — SERVER_ONLY_KEYS 의 runoffVote 와 이름이 겹치지 않아 위 허용 목록은 넓히지 않았다. 새로 생기는 경로는 이 둘뿐이고 받을 권리가 단계별로 갈린다:
 *  - .view.day.runoff(.cand/.step/.voted/.tally): runoff 단계에서 모든 소켓에 같다. 마감 전(step 0·1)에는 cand·step·voted(던진 좌석)뿐, 마감 뒤(step 2)에는 cand·step·tally(득표 수)뿐이다.
 *  - .view.me.ballot: 그 소켓 본인이 던진 후보 좌석(runoff step 1·2, 산 유권자 본인만). 남의 선택은 어떤 경로로도 가지 않는다.
 */
const RUNOFF_WIRE_PATHS: ReadonlySet<string> = new Set([".view.day.runoff", ".view.day.runoff.cand", ".view.day.runoff.step", ".view.day.runoff.voted", ".view.day.runoff.tally", ".view.me.ballot"]);
/**
 * 정치·긴장 장치(결정 0066)가 와이어에 더한 공개 경로 전부(L24) — 01·02·04·06 이 더한 것을 한 상수로 모았다. 이 목록을 넓히면 아래 "경로 목록 고정" 시험이 먼저 실패한다 —
 * 넓히려면 받을 권리(누가 언제 받는지)와 근거를 이 주석에 적고 시험의 기대 목록을 같이 고친다. 끝이 `.*` 인 항목은 그 아래 모든 경로다.
 *  - .view.players[].badge·badgeSwapped: 직업 주장(공개 값, 0066-1).
 *  - .to · .lines[].to: 귓속말 줄의 상대 좌석(공개 사실, 0066-2). .view.me.whisperUsed: 오늘 귓속말을 보냈는지(본인만).
 *  - .view.me.ballot: 본인이 고른 좌석(결선 0066-4·마지막 3인 0066-5, 본인만). .view.day.runoff.*: 결선 공개 값(cand·step·voted·tally).
 *  - .view.day.showdown.*: 마지막 3인 결전 공개 값(order·i·endsAt·doneAt·skip·word·voted·points, 0066-5 — 모두에게 같다, 개인 선택은 없다).
 * (22-12: .view.day.verdict.last·.view.day.ballots.* 는 지웠다 — 찬반 기록·결과 수가 와이어에 없다, D-14.)
 */
const POLITICS_PATHS_FULL: readonly string[] = [
  ".view.players[].badge",
  ".view.players[].badgeSwapped",
  ".to",
  ".lines[].to",
  ".view.me.ballot",
  ".view.me.whisperUsed",
  ".view.day.runoff.*",
  ".view.day.showdown.*",
];
/**
 * 기본판(결정 0072, 13-04, T-13-14): 허용 경로는 그 장치의 설정이 켜졌을 때만 목록에 든다. 꺼진 장치의 경로가 프레임에 나오면 실패한다 — 넓히지 않고 좁힌다.
 * me.ballot 은 결선·마지막 3인 중 하나라도 켜졌을 때만이다. 기본판은 허용 경로가 하나도 없다(22-12: 찬반 기록 day.ballots 삭제).
 */
function politicsPathsFor(r: Ruleset): readonly string[] {
  const on: Record<string, boolean> = {
    ".view.players[].badge": r.badge,
    ".view.players[].badgeSwapped": r.badge,
    ".to": r.whisper,
    ".lines[].to": r.whisper,
    ".view.me.ballot": r.runoff || r.showdown,
    ".view.me.whisperUsed": r.whisper,
    ".view.day.runoff.*": r.runoff,
    ".view.day.showdown.*": r.showdown,
  };
  return POLITICS_PATHS_FULL.filter((p) => on[p] === true);
}
const POLITICS_ALLOWED_PATHS: readonly string[] = politicsPathsFor(GAME_RULES);
/** path 가 list(기본은 POLITICS_ALLOWED_PATHS)에 드는가(`.*` 로 끝나는 항목은 그 경로 자신 또는 그 아래). */
const politicsAllowed = (path: string, list: readonly string[] = POLITICS_ALLOWED_PATHS): boolean =>
  list.some((p) => (p.endsWith(".*") ? path === p.slice(0, -2) || path.startsWith(`${p.slice(0, -1)}`) : path === p));
/**
 * 아침 결과 경로(15-06, D-08, T-15-23; 22-06 에서 심부름·목격·흔적이 지워졌다). 새 경로는 이 목록에 이유와 함께 넣어야 하고, 이 밖의 키가 아래 접두 아래에 보이면 시험이 실패한다.
 *  - .view.day.morning(.eliminated·.saved): 아침의 모든 view 에 같은 값.
 * 접두에 지운 키(me.errand·me.record·day.evidence)도 넣어 둔다 — 허용 목록에 없으니 다시 나타나면 위반이다.
 */
const FIFTEEN_PATHS: ReadonlySet<string> = new Set([".view.day.morning", ".view.day.morning.eliminated", ".view.day.morning.saved"]);
const FIFTEEN_PREFIXES = [".view.me.errand", ".view.me.record", ".view.day.morning", ".view.day.evidence"];
/** path 가 15페이즈 접두 중 하나의 그 키 자신 또는 그 아래인가(이름이 겹치는 기존 .view.me.records 는 아니다). */
const underFifteen = (path: string): boolean => FIFTEEN_PREFIXES.some((p) => path === p || path.startsWith(`${p}.`) || path.startsWith(`${p}[]`));
/** 경로 목록에서 허용 밖 15페이즈 경로. 비어 있어야 통과다. */
const fifteenViolations = (paths: readonly string[]): string[] => paths.filter((pth) => underFifteen(pth) && !FIFTEEN_PATHS.has(pth));
const ROLE_PATHS_DEAD = [...ROLE_PATHS_ALIVE, ".view.spectate.seats[].job"];
/** ended 단계 프레임에서만 더해지는 허용 경로(D-17, Pitfall 10): 결과 화면의 모든 직업. ended 이전 프레임에서는 누출이다. */
const ROLE_PATH_ENDED = ".view.result.seats[].job";
// 결과 공개 프레임(11-03, 결정 D-9·D-10, L35·L36): ended 전용 허용 집합이다 — 판 중(ended 이전) 프레임에는 이 경로도 resultLog 라는 문자열도 없다.
// 직업 단어는 claim 부분의 .lines[].v 에서만 허용한다(주장 이력의 값). 이 집합은 위 ROLE_PATHS_* 에 합치지 않는다.
const RESULT_LOG_FRAME_KEYS = "end,i,lines,part,t";
const RESULT_LOG_LINE_KEYS: Readonly<Record<string, string>> = {
  mafia: "at,n,seat,text",
  ghost: "at,n,seat,text",
  whisper: "at,n,seat,text,to",
  claim: "n,seat,v",
};
// .part 는 부분 이름 mafia 가 직업 단어와 겹쳐서 허용한다(부분 이름이지 누구의 직업도 아니다). 이 허용도 ended 전용이다.
const RESULT_LOG_ROLE_PATHS = new Set([".lines[].v", ".part"]);

const phaseOf = (phase: string) => (m: ServerMessage) => m.t === "state" && m.view.phase === phase;

// ---- world 프레임(06-08, T-06-16 → 08-09 결정 0060-8): 키·문자열 값은 허용 목록뿐이고, 게임 중 산 사람 소켓에는 산 좌석만 간다 ----
const WORLD_KEY_PATHS = new Set([".t", ".k", ".s", ".p", ".t0", ".v", ".at", ".ents", ".ents[].s", ".ents[].p", ".ents[].t0", ".ents[].v"]);
const WORLD_STRING_VALUES: Record<string, ReadonlySet<string>> = { ".t": new Set(["world"]), ".k": new Set(["move", "snap"]) };

// ---- typing 프레임(07-10, T-07-18): 키는 t·seat·on 뿐, 문자열 값은 .t "typing" 뿐이다 ----
const TYPING_KEY_PATHS = new Set([".t", ".seat", ".on"]);
// ---- chat 프레임(07-11, 누설 검사 (a)(b)(c)): 키는 t·ch·seat·seq·text·at 뿐, .t 는 "chat", .ch 는 all|mafia|ghost 이고 mafia·ghost 는 받을 권리 있는 소켓에서만 나온다 ----
// 결정 0061-11: ".k" 는 서버가 사망 전환에서 만든 카드 표시(will|note)이고 공개 정보다. 사람이 보낸 줄에는 없다. 다른 경로는 넓히지 않는다.
// 결정 0066-2: ".to" 는 귓속말 줄(k whisper·whispered)의 상대 좌석이다 — 누가 누구에게 귓속말을 보냈는지는 공개 사실이고(본문만 비공개) 줄 종류 값은 아래 CHAT_KIND_VALUES 뿐이다.
const CHAT_KEY_PATHS = new Set([".t", ".ch", ".seat", ".seq", ".text", ".at", ".k", ".to"]);
/** chat 줄 종류(.k)의 허용 값 집합: 카드(결정 0061-11)와 귓속말(결정 0066-2). 새 종류는 이 집합에 근거와 함께 더한다. */
const CHAT_KIND_VALUES: ReadonlySet<string> = new Set(["will", "note", "whisper", "whispered"]);
// ---- chatLog 프레임(07-14, 누설 검사 (d)): hello 직후 한 번. 키는 t·lines[]·ch·seat·seq·text·at 뿐이고 수신자 마스크(r)·쓰기 순번(g)·일차(n)는 없다 ----
// 결정 0061-11: ".lines[].k" 는 서버가 사망 전환에서 만든 카드 표시, 공개 정보. 다른 경로는 넓히지 않는다.
const CHATLOG_KEY_PATHS = new Set([".t", ".lines", ".lines[].ch", ".lines[].seat", ".lines[].seq", ".lines[].text", ".lines[].at", ".lines[].k", ".lines[].to"]); // ".lines[].to": 귓속말 상대 좌석(결정 0066-2, 공개 사실)
// ---- chatReject 프레임(07-11): 키는 t·why 뿐, 문자열 값은 .t "chatReject" 와 .why(거절 이유 코드)뿐이다. 보낸 사람 소켓에만 간다 ----
const CHAT_REJECT_KEY_PATHS = new Set([".t", ".why"]);

/**
 * 각 소켓의 프레임 목록에서 world 프레임을 본다(08-09, 결정 0060-8). 게임 중에도 지도 단계에서 world 프레임이 나갈 수 있으나
 * 산 사람 소켓이 받은 world 프레임의 좌석은 그 시점(마지막으로 받은 state)의 산 좌석뿐이다 — 유령의 위치가 산 사람 폰에 가지 않는다(GHOST-01).
 * 유령 소켓은 자기가 탈락했다는 state 를 받은 뒤 전원 좌석을 받을 수 있다(새 유령 snap). 허용 목록(키·문자열 값)은 그대로다(토큰·id·역할 없음).
 * 각 소켓이 로비에서 적어도 하나(hello 뒤 snap)는 받았다.
 */
function assertWorldFrames(socks: TestSocket[]): void {
  for (const sock of socks) {
    let started = false;
    let worlds = 0;
    let mySeat = -1;
    let meAlive = true;
    let aliveSeats = new Set<number>();
    for (const raw of collect(sock)) {
      const msg = JSON.parse(raw) as ServerMessage;
      if (msg.t === "state") {
        if (msg.view.phase !== "lobby") started = true;
        mySeat = msg.view.me.seat;
        aliveSeats = new Set(msg.view.players.filter((p) => p.alive !== false).map((p) => p.seat));
        meAlive = aliveSeats.has(mySeat);
      }
      if (msg.t !== "world") continue;
      worlds += 1;
      for (const path of keyPaths(msg)) expect(WORLD_KEY_PATHS.has(path)).toBe(true);
      for (const [path, value] of stringPaths(msg)) expect(WORLD_STRING_VALUES[path]?.has(value) === true).toBe(true);
      if (!started || !meAlive) continue;
      // 게임 중 산 사람 소켓: 프레임의 좌석은 모두 그 시점 산 좌석이다.
      const seats = msg.k === "snap" ? msg.ents.map((e) => e.s) : [msg.s];
      expect(seats.filter((s) => !aliveSeats.has(s)).join(",")).toBe("");
    }
    expect(worlds).toBeGreaterThan(0);
  }
}

describe("6명 한 판(두 밤·두 아침, 행동·마피아 채팅·탈락·관전 포함) 전수 누출 검사", () => {
  it("모든 프레임·HTTP 응답에 남의 토큰·역할·동료가 없고 역할 수는 구성표와 같다", { timeout: 60_000 }, async () => {
    const http: Recorded[] = [];
    const record = async (res: Response, owner: string | null): Promise<string> => {
      const text = await res.text();
      http.push({ owner, body: text });
      return text;
    };

    // 방 만들기와 5명 참가 — 응답은 본인 토큰만 담는다.
    const created = await exports.default.fetch("http://x/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ nickname: "방장" }),
    });
    const createdBody = (await created.json()) as { code: string; token: string };
    http.push({ owner: createdBody.token, body: JSON.stringify(createdBody) });
    const code = createdBody.code;

    const players: Player[] = [{ nickname: "방장", token: createdBody.token, sock: await connect(code) }];
    await hello(players[0]!.sock, createdBody.token);
    for (let i = 1; i < 6; i += 1) {
      const res = await exports.default.fetch(`http://x/api/rooms/${code}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nickname: `손님${i}` }),
      });
      const joined = (await res.json()) as { token: string };
      http.push({ owner: joined.token, body: JSON.stringify(joined) });
      const sock = await connect(code);
      await hello(sock, joined.token);
      players.push({ nickname: `손님${i}`, token: joined.token, sock });
    }

    // 비인증 미리보기와 오류 응답을 단계마다 모은다.
    const probe = async (withJoin: boolean): Promise<void> => {
      await record(await exports.default.fetch(`http://x/api/rooms/${code}`), null);
      // 대기실에서는 참가가 성공해 자리가 늘어나므로, 시작 뒤(409 GAME_STARTED)에만 참가 응답을 모은다.
      if (!withJoin) return;
      await record(
        await exports.default.fetch(`http://x/api/rooms/${code}/join`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ nickname: "늦은손님" }),
        }),
        null,
      );
    };
    await probe(false); // lobby

    const waitAll = async (phase: string): Promise<void> => {
      for (const p of players) await nextFrame(p.sock, phaseOf(phase));
    };
    send(players[0]!.sock, { t: "start" });
    await waitAll("assigning");
    await probe(true);

    const stub = env.ROOM.getByName(code);
    await forceDue(code, "phaseEndsAt");
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await waitAll("roleReveal");
    await probe(true);

    await forceDue(code, "phaseEndsAt");
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await waitAll("dayAnnounce");
    await probe(true);

    // ---- 두 밤·두 아침을 실제 행동과 마피아 채팅으로 돌린다 ----
    for (const p of players) await flush(p.sock);
    const socks = players.map((p) => p.sock);
    const actors: Actor[] = players.map((p) => {
      const states = collect(p.sock)
        .map((raw) => JSON.parse(raw) as ServerMessage)
        .filter((m): m is Extract<ServerMessage, { t: "state" }> => m.t === "state");
      const me = states[states.length - 1]!.view.me;
      return { ...p, seat: me.seat, role: me.role! };
    });
    const withRole = (role: RoleId): Actor[] => actors.filter((a) => a.role === role).sort((a, b) => a.seat - b.seat);
    const [mafiaA, mafiaB] = withRole("mafia") as [Actor, Actor];
    const police = withRole("police")[0]!;
    const doctor = withRole("doctor")[0]!;
    const [victimX, victimY] = withRole("citizen") as [Actor, Actor]; // X 는 1일차 밤, Y 는 2일차 밤에 탈락한다
    /** 행동을 보내고, 서버가 처리·전송을 마칠 때까지(pong) 기다린다 — 곧바로 마감을 당겨도 행동이 뒤늦게 도착하지 않는다. */
    const act = async (who: Actor, msg: unknown): Promise<void> => {
      send(who.sock, msg);
      await flush(who.sock);
    };

    // 채팅 줄 번호는 채널별로 DO 가 센다(저장·복원은 07-14) — 단계를 넘길 때 DO 를 evict 하지 않는 advanceToKeep 으로 넘겨 라이브 번호가 이어지는지 본다. 복원은 아래 끝에서 따로 본다.
    // 같은 사람의 연속 전송은 600ms 간격·같은 문장 3초 제한(D5)에 걸리므로 줄마다 보낸 사람을 달리한다.

    // 1일차: 토론(살아 있는 시민 Y 가 공개 한 줄 — all 줄 1번) → 밤 (07-08: 순차 주장 단계 없음)
    await advanceToKeep(code, socks, "discussion");
    await probe(true);
    await act(victimY, chatMsg(victimY.sock, "저 아니에요"));
    await advanceToKeep(code, socks, "night");
    await probe(true);

    // 1일차 밤: 마피아 둘이 X 를, 경찰이 마피아 A 를, 의사가 자신을 지목하고, 마피아 A 가 밤 채팅(mafia 줄 1번)을 보낸다.
    await act(mafiaA, { t: "pick", target: victimX.seat });
    await act(mafiaB, { t: "pick", target: victimX.seat });
    await act(police, { t: "pick", target: mafiaA.seat });
    await act(doctor, { t: "pick", target: doctor.seat });
    // 입력 중(07-10): 산 마피아 A 의 켜짐·꺼짐은 산 마피아 B 에게만 간다. 산 시민 Y 의 신호는 아무에게도 가지 않는다(채널이 없다).
    await act(mafiaA, { t: "typing", on: true, pk: phaseKeyOf(mafiaA.sock) });
    await act(mafiaA, { t: "typing", on: false, pk: phaseKeyOf(mafiaA.sock) });
    await act(victimY, { t: "typing", on: true, pk: phaseKeyOf(victimY.sock) });
    // 산 시민 Y 의 밤 전송은 채널이 없어 폐기된다 — Y 소켓에만 chatReject{phase} 가 가고 아무에게도 줄이 가지 않는다(T-07-26).
    await act(victimY, chatMsg(victimY.sock, "저 시민이에요"));
    await act(mafiaA, chatMsg(mafiaA.sock, "그 사람으로 가요"));
    await advanceToKeep(code, socks, "morning"); // X 탈락
    await probe(true);

    // 2일차: 토론(경찰이 공개 한 줄 — all 줄 2번, 탈락자 X 가 탈락자 줄 — ghost 줄 1번) → 밤(마피아 둘이 Y 를, 경찰이 마피아 B 를 지목, 마피아 B 가 채팅 — mafia 줄 2번) → 아침
    await advanceToKeep(code, socks, "discussion");
    await probe(true);
    await act(police, chatMsg(police.sock, "누가 수상해요?"));
    await act(victimX, chatMsg(victimX.sock, "구경 중이에요"));
    await advanceToKeep(code, socks, "night");
    await probe(true);
    await act(mafiaA, { t: "pick", target: victimY.seat });
    await act(mafiaB, { t: "pick", target: victimY.seat });
    await act(police, { t: "pick", target: mafiaB.seat });
    await act(mafiaB, chatMsg(mafiaB.sock, "동의해요"));
    await advanceToKeep(code, socks, "morning"); // Y 탈락
    await probe(true);
    // 아침: 방금 탈락한 Y 가 탈락자 줄(ghost 줄 2번)을 보낸다 — 탈락자 X·Y 만 받는다. 시험이 빨라 Y 의 600ms 간격이 안 지났으므로 전송 기록만 비운다.
    await resetChatRates(code);
    await act(victimY, chatMsg(victimY.sock, "아쉽네요"));
    for (const p of players) await flush(p.sock);

    // ---- 검사 ----
    const allTokens = players.map((p) => p.token);

    // world 프레임은 키·문자열이 허용 목록 안이고 게임 중 산 사람 소켓에는 그 시점 산 좌석만 갔다(06-08, 08-09).
    assertWorldFrames(players.map((p) => p.sock));

    // HTTP 응답: 비인증 응답에는 토큰이 하나도 없고, 본인 응답에는 남의 토큰이 없다.
    for (const r of http) {
      for (const t of allTokens) {
        if (t !== r.owner) expect(r.body.includes(t)).toBe(false);
      }
    }
    // 비인증 응답: lobby 1 + assigning·roleReveal·dayAnnounce 각 2 + (1일차 토론·밤·아침, 2일차 토론·밤·아침) 각 2.
    expect(http.filter((r) => r.owner === null).length).toBe(19);

    const finalViews: RoomView[] = [];
    for (const p of players) {
      const raws = collect(p.sock);
      expect(raws.length).toBeGreaterThan(0);
      const roles = new Set<string>();
      for (const raw of raws) {
        // 남의 토큰은 어떤 프레임에도 없다(본인 토큰도 서버는 보내지 않는다).
        for (const t of allTokens) expect(raw.includes(t)).toBe(false);
        const msg = JSON.parse(raw) as ServerMessage;
        const paths = keyPaths(msg);
        for (const path of paths) {
          const key = path.slice(path.lastIndexOf(".") + 1);
          expect(FORBIDDEN_KEYS.includes(key)).toBe(false);
          // role·allies 는 오직 view.me 안에만 있다.
          if (key === "role" || key === "allies") expect(path).toBe(`.view.me.${key}`);
        }
        // 서버 전용 차례 키는 어떤 프레임의 어떤 경로에도 없다(T-03.1-06).
        // 22-12: .view.day.verdict 예외가 없다 — 서버 전용 이름은 어떤 경로에도 없다. 찬반 기록(ballots)·개인 선택(votes) 문자열도 어느 프레임에도 없다(D-14·D-25).
        for (const path of paths) expect(SERVER_ONLY_KEYS.includes(path.slice(path.lastIndexOf(".") + 1))).toBe(false);
        expect(raw.includes('"ballots"') || raw.includes('"votes"')).toBe(false);
        if (msg.t !== "state") continue;
        // day.turn 은 순차 지목이 켜졌을 때(판 규칙의 pickTurn)만 지목 단계에 있다. 기본판(결정 0072)에서는 어느 단계에도 키가 없다(07-08, 09.1 — 결정 0063-1).
        expect(`${msg.view.phase}:${Object.hasOwn(msg.view.day ?? {}, "turn")}`).toBe(`${msg.view.phase}:${GAME_RULES.pickTurn && msg.view.phase === "nomination"}`);
        for (const pl of msg.view.players) {
          expect(Object.keys(pl).sort()).toEqual(["alive", "animal", "connected", "isHost", ...(pl.look !== undefined ? ["look"] : []), "nickname", "seat"]); // look 은 사용자가 고른 공개 의상이다.
        }
        if (msg.view.phase === "lobby" || msg.view.phase === "assigning") {
          expect(msg.view.me.role).toBeUndefined();
          expect(msg.view.me.allies).toBeUndefined();
        }
        if (msg.view.me.role !== undefined) roles.add(msg.view.me.role);
        if (msg.view.phase === "morning") finalViews.push(msg.view);
      }
      expect(roles.size).toBeLessThanOrEqual(1);
    }

    // 구성표(6명: 마피아 2·경찰 1·의사 1·시민 2)와 동료 정보의 교차 일치.
    const lastViews = players.map((p) => {
      const states = collect(p.sock)
        .map((raw) => JSON.parse(raw) as ServerMessage)
        .filter((m): m is Extract<ServerMessage, { t: "state" }> => m.t === "state");
      return states[states.length - 1]!.view;
    });
    const counts: Record<string, number> = {};
    for (const v of lastViews) counts[v.me.role!] = (counts[v.me.role!] ?? 0) + 1;
    expect(counts).toEqual({ mafia: 2, police: 1, doctor: 1, citizen: 2 });
    const mafiaSeats = lastViews.filter((v) => v.me.role === "mafia").map((v) => v.me.seat);
    for (const v of lastViews) {
      if (v.me.role === "mafia") {
        expect(v.me.allies).toEqual(mafiaSeats.filter((s) => s !== v.me.seat));
      } else {
        expect(v.me.allies).toBeUndefined();
      }
    }
    expect(finalViews.length).toBeGreaterThan(0);

    // ---- 밤·관전 불변식 (결정 0021, D-07, D-17, NIGHT-02, COMM-04) ----
    // 이 시나리오에서 누가 어느 밤에 무엇을 골랐는지(일차 → seat → 대상).
    const pickedIn: Record<number, Map<number, number>> = {
      1: new Map([
        [mafiaA.seat, victimX.seat],
        [mafiaB.seat, victimX.seat],
        [police.seat, mafiaA.seat],
        [doctor.seat, doctor.seat],
      ]),
      2: new Map([
        [mafiaA.seat, victimY.seat],
        [mafiaB.seat, victimY.seat],
        [police.seat, mafiaB.seat],
      ]),
    };
    const allSeats = [...actors].sort((x, y) => x.seat - y.seat).map((x) => ({ seat: x.seat, job: x.role }));
    const diedAt = new Map<number, string>(); // seat → 탈락 state 의 "단계 일차"
    const allLines = new Map<number, number[]>(); // seat → 받은 ch all 줄 번호(받은 순서)
    const mafiaLines = new Map<number, number[]>(); // seat → 받은 ch mafia 줄 번호
    const ghostLines = new Map<number, number[]>(); // seat → 받은 ch ghost 줄 번호
    const rejects = new Map<number, string[]>(); // seat → 받은 chatReject 의 why
    const liveChats = new Map<number, string[]>(); // seat → 라이브로 받은 chat 줄 'ch/seat/seq/text'(받은 순서) — 복원 chatLog 와 견준다
    const typingCounts = new Map<number, number>(); // seat → 받은 typing 프레임 수
    const sawChatMafia = new Set<number>(); // me.chat 이 "mafia" 인 view 를 받은 seat
    const morningsByDay = new Map<number, Set<string>>(); // 일차 → day.morning JSON 모음
    const morningSeen = new Map<number, Set<number>>(); // 일차 → 아침 state 를 받은 seat
    const saw = { ally: new Set<number>(), records: new Set<number>(), pick: new Set<number>(), tally: new Set<number>(), sure: new Set<number>(), spectatePicksX: false };

    for (const a of actors) {
      let dead = false;
      let phase = "";
      let day = 0;
      let morningNo = 0; // 이 소켓이 지금까지 본 아침 수
      const alls: number[] = [];
      const mafias: number[] = [];
      const ghosts: number[] = [];
      const rejected: string[] = [];
      const lived: string[] = [];
      let typings = 0;
      for (const raw of collect(a.sock)) {
        const msg = JSON.parse(raw) as ServerMessage;
        // 서버가 거부한 행동이 없다 — 시나리오의 모든 행동은 받아들여졌다.
        expect(msg.t === "error").toBe(false);
        const paths = keyPaths(msg);
        if (msg.t === "state") {
          const v = msg.view;
          if (v.phase === "morning" && phase !== "morning") morningNo += 1;
          phase = v.phase;
          if (v.day) day = v.day.n;
          if (v.players.find((pl) => pl.seat === a.seat)?.alive === false && !dead) {
            dead = true;
            diedAt.set(a.seat, `${phase} ${day}`);
          }
        }
        // (1)(2) spectate: 살아 있는 동안은 경로 어디에도 없고, 탈락한 뒤에는 모든 state 에 있다.
        const hasSpectate = paths.some((pth) => pth === ".view.spectate" || pth.startsWith(".view.spectate."));
        expect(hasSpectate).toBe(dead && msg.t === "state");
        if (msg.t === "state" && dead) {
          const spectate = msg.view.spectate!;
          expect(JSON.stringify(spectate.seats)).toBe(JSON.stringify(allSeats));
          // 지난 밤 정보 없음: picks 는 밤 state 에만 있다.
          expect(spectate.picks !== undefined).toBe(phase === "night");
          if (phase === "night" && a.seat === victimX.seat && day === 2 && spectate.picks!.mafia.includes(victimY.seat)) {
            saw.spectatePicksX = true;
          }
        }
        // (3a) 아침 결과 경로(15-06): 허용 목록 안이고, 지운 심부름·목격·증거 키는 어떤 프레임에도 없다.
        expect(fifteenViolations(paths).join(" | ")).toBe("");
        // (3) 비공개 키는 받을 사람에게만.
        // 일지(D-10): 경찰·마피아·의사 본인만, 역할마다 줄 키가 다르다. 시민(탈락한 시민 관전 소켓 포함)에게는 어떤 프레임에도 없다.
        if (paths.includes(".view.me.records")) {
          expect(["police", "mafia", "doctor"].includes(a.role)).toBe(true);
          saw.records.add(a.seat);
        }
        const lineKeys = paths.filter((pth) => pth.startsWith(".view.me.records[].")).map((pth) => pth.slice(".view.me.records[].".length));
        for (const key of lineKeys) {
          expect(["n", "target", "isMafia", "died"].includes(key)).toBe(true);
          if (key === "isMafia") expect(a.role).toBe("police"); // 수사일지의 키는 경찰 프레임에만
          if (key === "died") expect(a.role).toBe("mafia"); // 암살일지의 키는 마피아 프레임에만
        }
        if (a.role === "doctor") expect(lineKeys.every((key) => key === "n" || key === "target")).toBe(true); // 치료일지에는 n,target 뿐
        if (a.role === "citizen") expect(paths.some((pth) => pth.startsWith(".view.me.records"))).toBe(false);
        // 일지 줄 안에는 문자열이 없다 — 숫자·불리언뿐이다.
        if (msg.t === "state") for (const r of msg.view.me.records ?? []) for (const v of Object.values(r)) expect(typeof v === "string").toBe(false);
        if (paths.includes(".view.me.allyPicks")) {
          expect(a.role).toBe("mafia");
          expect(dead).toBe(false);
          saw.ally.add(a.seat);
        }
        // 마피아 집계(결정 0061-7): 밤에 산 마피아 본인 소켓에서만 나온다. 마피아가 아닌 소켓·탈락자·낮·아침에서 이 경로가 나오면 실패한다.
        if (paths.some((pth) => pth.startsWith(".view.me.nightTally") || pth === ".view.me.nightSure")) {
          expect(`${a.role}/${dead}/${phase}`).toBe("mafia/false/night");
          if (paths.includes(".view.me.nightTally")) saw.tally.add(a.seat);
          if (paths.includes(".view.me.nightSure")) saw.sure.add(a.seat);
        }
        if (msg.t === "state" && msg.view.me.pick !== undefined) {
          expect(phase).toBe("night");
          expect(String(msg.view.me.pick)).toBe(String(pickedIn[day]?.get(a.seat)));
          saw.pick.add(a.seat);
        }
        // (4) 역할·주장 값 문자열은 허용 경로에만. chat 의 .ch 값 mafia 는 그 밤의 산 마피아·탈락자 소켓에서만 허용한다(누설 검사 (c)).
        const allowed = dead ? ROLE_PATHS_DEAD : ROLE_PATHS_ALIVE;
        for (const [pth, value] of stringPaths(msg)) {
          if (!ROLE_WORDS.has(value)) continue;
          const chOk = msg.t === "chat" && pth === ".ch" && value === "mafia" && phase === "night" && (dead || a.role === "mafia");
          expect(`${pth}=${value}:${allowed.includes(pth) || chOk}`).toBe(`${pth}=${value}:true`);
        }
        // (7) typing 프레임(07-10): 키·문자열 값은 허용 목록뿐이고, 밤에는 살아 있는 마피아와 탈락자 소켓만 받는다 — 시민 편 소켓은 0건.
        if (msg.t === "typing") {
          for (const pth of paths) expect(TYPING_KEY_PATHS.has(pth)).toBe(true);
          for (const [pth, value] of stringPaths(msg)) expect(`${pth}=${value}`).toBe(".t=typing");
          expect(phase).toBe("night");
          if (!dead) expect(a.role).toBe("mafia");
          typings += 1;
        }
        // (8) me.chat 의 값 mafia 는 그 밤의 산 마피아 소켓에서만 나온다(받을 권리가 있는 소켓 조건으로만 허용).
        if (msg.t === "state" && msg.view.me.chat === "mafia") {
          expect(`${a.role}/${dead}/${msg.view.phase}`).toBe("mafia/false/night");
          sawChatMafia.add(a.seat);
        }
        // (a)(b)(c) chat 프레임: 키·문자열 값은 허용 목록뿐이고, 채널마다 받을 권리가 있는 소켓에만 온다 — 시민 편 소켓은 mafia·ghost 줄을 한 줄도 받지 않는다.
        if (msg.t === "chat") {
          for (const pth of paths) expect(CHAT_KEY_PATHS.has(pth)).toBe(true);
          for (const [pth, value] of stringPaths(msg)) {
            if (pth === ".t") expect(value).toBe("chat");
            if (pth === ".ch") expect(["all", "mafia", "ghost"].includes(value)).toBe(true);
          }
          lived.push(`${msg.ch}/${msg.seat}/${msg.seq}/${msg.text}`);
          if (msg.ch === "all") alls.push(msg.seq);
          else if (msg.ch === "mafia") {
            expect(`${phase}/${dead || a.role === "mafia"}`).toBe("night/true"); // 밤의 산 마피아 또는 탈락자
            mafias.push(msg.seq);
          } else {
            expect(dead).toBe(true); // ghost 줄은 탈락자만
            ghosts.push(msg.seq);
          }
        }
        // chatReject: 보낸 사람(밤의 산 시민 Y) 소켓에만, 키는 t·why 뿐이고 이유는 phase 하나(역할을 말하지 않는다).
        if (msg.t === "chatReject") {
          for (const pth of paths) expect(CHAT_REJECT_KEY_PATHS.has(pth)).toBe(true);
          rejected.push(msg.why);
        }
        // (5) 아침 결과.
        if (msg.t === "state" && msg.view.phase === "morning") {
          const set = morningsByDay.get(day) ?? new Set<string>();
          set.add(JSON.stringify(msg.view.day?.morning));
          morningsByDay.set(day, set);
          const seen = morningSeen.get(day) ?? new Set<number>();
          seen.add(a.seat);
          morningSeen.set(day, seen);
        }
      }
      allLines.set(a.seat, alls);
      mafiaLines.set(a.seat, mafias);
      ghostLines.set(a.seat, ghosts);
      rejects.set(a.seat, rejected);
      liveChats.set(a.seat, lived);
      typingCounts.set(a.seat, typings);
    }

    // (7)(8) 받을 사람은 실제로 받았다: 1일차 밤 마피아 A 의 켜짐·꺼짐 두 프레임은 B 만 받고, 나머지(시민 편·A 자신)는 0건이다. 산 마피아 둘은 me.chat "mafia" 를 봤다.
    for (const a of actors) expect(`${a.seat}:${typingCounts.get(a.seat)}`).toBe(`${a.seat}:${a === mafiaB ? 2 : 0}`);
    expect([...sawChatMafia].sort().join(",")).toBe([mafiaA.seat, mafiaB.seat].sort().join(","));

    // 누가 어느 아침에 탈락했는가: X 는 1일차 아침, Y 는 2일차 아침에 처음 탈락 state 를 받는다. 나머지는 끝까지 살아 있다.
    expect([...diedAt.entries()].sort((x, y) => x[0] - y[0])).toEqual(
      [[victimX.seat, "morning 1"], [victimY.seat, "morning 2"]].sort((x, y) => (x[0] as number) - (y[0] as number)),
    );
    // (2) 관전자 X 는 2일차 밤에 마피아 선택(spectate.picks.mafia ∋ Y)을 봤다.
    expect(saw.spectatePicksX).toBe(true);
    // (3) 받을 사람은 실제로 받았다 — 아무도 못 받는 검사가 되지 않게.
    expect([...saw.records].sort()).toEqual([police.seat, mafiaA.seat, mafiaB.seat, doctor.seat].sort());
    expect([...saw.ally].sort()).toEqual([mafiaA.seat, mafiaB.seat].sort());
    expect([...saw.pick].sort()).toEqual([mafiaA.seat, mafiaB.seat, police.seat, doctor.seat].sort());
    expect([...saw.tally].sort()).toEqual([mafiaA.seat, mafiaB.seat].sort()); // 집계는 산 마피아 둘만 받았고, 둘 다 같은 대상을 골라 확정도 받았다
    expect([...saw.sure].sort()).toEqual([mafiaA.seat, mafiaB.seat].sort());

    // (5) 두 아침 각각 모든 소켓이 같은 day.morning 이고 각각 {eliminated} 하나뿐이다(문구 번호 없음, 결정 0061-17).
    for (const day of [1, 2]) {
      expect(morningsByDay.get(day)!.size).toBe(1);
      expect(morningSeen.get(day)!.size).toBe(6);
    }
    const morning1 = JSON.parse([...morningsByDay.get(1)!][0]!) as { eliminated?: number };
    const morning2 = JSON.parse([...morningsByDay.get(2)!][0]!) as { eliminated?: number };
    // 피해자가 나온 아침의 키는 eliminated 하나뿐이다.
    expect(Object.keys(morning1)).toEqual(["eliminated"]);
    expect(morning1.eliminated).toBe(victimX.seat);
    expect(Object.keys(morning2)).toEqual(["eliminated"]);
    expect(morning2.eliminated).toBe(victimY.seat);

    // 일지는 본인 역할의 것만: 마피아 둘은 같은 암살일지(두 밤 모두 died true), 의사는 자기 치료일지, 시민은 키 없음.
    const lastOf = (a: Actor) => lastViews[actors.findIndex((x) => x === a)]!;
    const assassination = JSON.stringify([
      { n: 1, target: victimX.seat, died: true },
      { n: 2, target: victimY.seat, died: true },
    ]);
    expect(JSON.stringify(lastOf(mafiaA).me.records)).toBe(assassination);
    expect(JSON.stringify(lastOf(mafiaB).me.records)).toBe(assassination);
    expect(JSON.stringify(lastOf(doctor).me.records)).toBe(JSON.stringify([{ n: 1, target: doctor.seat }]));
    // 탈락한 시민 X·Y 는 관전자가 되어도 일지가 없다(spectate 는 직업·지목만, 일지는 역할의 몫).
    for (const a of [victimX, victimY]) expect("records" in lastOf(a).me).toBe(false);

    // 경찰만 수사 기록을 받는다: 두 밤의 기록이 쌓여 있다.
    const policeLast = lastViews[actors.findIndex((x) => x === police)]!;
    expect(JSON.stringify(policeLast.me.records)).toBe(
      JSON.stringify([
        { n: 1, target: mafiaA.seat, isMafia: true },
        { n: 2, target: mafiaB.seat, isMafia: true },
      ]),
    );

    // (6) 채널마다 따로 센 줄 번호(리서치 Pitfall 1, 결정 0058-5): 공개 줄(ch all)은 마피아·탈락자 줄 때문에 틈이 생기지 않는다 — 모든 소켓이 1, 2 를 받는다.
    for (const a of actors) expect(`${a.seat}:${allLines.get(a.seat)!.join(",")}`).toBe(`${a.seat}:1,2`);
    // 밤 마피아 줄 번호는 밤마다 1부터가 아니라 판 내내 이어진다(가정 A3): 산 마피아 둘은 1·2, 2일차 밤에 이미 탈락한 X 는 2 만, 나머지는 한 줄도 받지 않는다.
    for (const a of actors) {
      const expected = a.role === "mafia" ? "1,2" : a === victimX ? "2" : "";
      expect(`${a.seat}:${mafiaLines.get(a.seat)!.join(",")}`).toBe(`${a.seat}:${expected}`);
    }
    // 탈락자 줄: X 의 2일차 줄(1번)은 X 만, Y 의 아침 줄(2번)은 X·Y 가 받는다 — 산 사람 소켓은 한 줄도 받지 않는다.
    for (const a of actors) {
      const expected = a === victimX ? "1,2" : a === victimY ? "2" : "";
      expect(`${a.seat}:${ghostLines.get(a.seat)!.join(",")}`).toBe(`${a.seat}:${expected}`);
    }
    // 거절: 밤의 산 시민 Y 의 전송 하나뿐이고 Y 소켓에만 갔다.
    for (const a of actors) expect(`${a.seat}:${rejects.get(a.seat)!.join(",")}`).toBe(`${a.seat}:${a === victimY ? "phase" : ""}`);

    // ---- 재접속 복원 (07-14, 누설 검사 (d), 결정 0058-2): 판이 끝난 자리에서 모두 새 소켓으로 다시 hello 한다 ----
    // 복원 chatLog 는 라이브로 받은 줄과 같고(보낼 때의 마스크로만), 키는 허용 목록뿐이며(r·g·n 없음), mafia·ghost 값은 받을 권리 있는 소켓에서만 나온다.
    for (const a of actors) {
      const again = await connect(code);
      send(again, { t: "hello", token: a.token });
      const logFrame = (await nextFrame(again, (m) => m.t === "chatLog")) as Extract<ServerMessage, { t: "chatLog" }>;
      const raw = collect(again).find((f) => (JSON.parse(f) as ServerMessage).t === "chatLog")!;
      for (const t of allTokens) expect(raw.includes(t)).toBe(false);
      for (const path of keyPaths(logFrame)) {
        expect(`${path}:${CHATLOG_KEY_PATHS.has(path)}`).toBe(`${path}:true`);
        expect(FORBIDDEN_KEYS.includes(path.slice(path.lastIndexOf(".") + 1))).toBe(false);
      }
      for (const [pth, value] of stringPaths(logFrame)) {
        if (pth === ".t") expect(value).toBe("chatLog");
        if (pth !== ".lines[].ch") continue;
        expect(["all", "mafia", "ghost"].includes(value)).toBe(true);
        // mafia 줄: 산 마피아, 또는 그 밤(2일차 밤)에 이미 탈락해 있던 X. ghost 줄: 탈락자 X·Y.
        if (value === "mafia") expect(`${a.seat}:${a.role === "mafia" || a === victimX}`).toBe(`${a.seat}:true`);
        if (value === "ghost") expect(`${a.seat}:${a === victimX || a === victimY}`).toBe(`${a.seat}:true`);
      }
      const restored = logFrame.lines.map((l) => `${l.ch}/${l.seat}/${l.seq}/${l.text}`).join("|");
      expect(`${a.seat}:${restored}`).toBe(`${a.seat}:${liveChats.get(a.seat)!.join("|")}`);
      // 살아 있던 시민 편(경찰·의사)은 mafia·ghost 줄이 0건이고, 산 사람 기록에는 ghost 줄이 0건이다.
      if (a.role !== "mafia" && a !== victimX && a !== victimY) expect(restored.includes("mafia/") || restored.includes("ghost/")).toBe(false);
    }
  });
});

// ---- 처형·처형 무효·종료를 지나는 6명 한 판(04-09): 모든 실제 프레임의 받는 사람 규칙 (결정 0036-12) ----

describe("6명 한 판: 낮 처형(토론 끝내기·지목·변론·찬반·처형)·처형 무효·종료 전수 프레임 누출 검사 (DAY-03~07, GHOST-01, 결정 0053·0060, D-09, D-17)", () => {
  it(
    "1일차 토론 끝내기 → 지목 → 변론 → 찬반(한 사람이 값을 바꿈) → 처형(마피아 A) → 의사가 지킨 밤 → 2일차 지목 동률 밤 → 3일차 마지막 마피아 처형 → 종료: 모든 프레임이 받는 사람 규칙을 지킨다",
    { timeout: 90_000 },
    async () => {
      const room = await seat(5, 0);
      const code = room.code;
      const socks = [room.host, ...room.guests.map((g) => g.sock)];
      const allTokens = [room.hostToken, ...room.guests.map((g) => g.token)];

      // 로비 의상 대본(결정 D-6): 역할이 정해지기 전에 두 좌석이 직업 이름과 같은 단어의 의상을 고른다. 프레임 검사는 players[].look 값이 이 대본의 값뿐임을 본다(실제 역할이 아니다).
      const dressScript = new Map<number, string>([
        [room.guests[0]!.seat, "mafia"],
        [room.guests[1]!.seat, "doctor"],
      ]);
      for (const g of [room.guests[0]!, room.guests[1]!]) {
        send(g.sock, { t: "dress", look: dressScript.get(g.seat) });
        for (const sock of socks) await settle(sock, mark(sock));
      }

      send(room.host, { t: "start" });
      for (const sock of socks) await nextFrame(sock, phaseOf("assigning"));
      await advanceTo(code, socks, "dayAnnounce");
      for (const sock of socks) await settle(sock, mark(sock));
      const actors: SeatedActor[] = actorsOf(room);
      const withRole = (role: RoleId): SeatedActor[] => actors.filter((a) => a.role === role).sort((a, b) => a.seat - b.seat);
      const [mafiaA, mafiaB] = withRole("mafia") as [SeatedActor, SeatedActor];
      const police = withRole("police")[0]!;
      const doctor = withRole("doctor")[0]!;
      const victimX = withRole("citizen")[0]!;

      /** 서버가 이 행동을 처리·전송할 때까지(pong) 기다린다 — 곧바로 마감을 당겨도 행동이 뒤늦게 도착하지 않는다. */
      const act = async (who: SeatedActor, msg: unknown): Promise<ServerMessage[]> => {
        const from = mark(who.sock);
        send(who.sock, msg);
        return settle(who.sock, from);
      };
      const dayNow = (): number => lastViewOf(actors[0]!.sock).day?.n ?? 0;
      const waitAll = async (phase: string): Promise<void> => {
        for (const sock of socks) await nextFrame(sock, phaseOf(phase));
      };
      /** 다음 마감을 닫고 모든 소켓이 그 단계 state 를 받을 때까지. */
      const closeInto = async (phase: string): Promise<void> => {
        // 09.1-03: 지목은 순차(여러 마감)일 수 있어 저장된 단계가 phase 가 될 때까지 마감을 거듭 당긴다(결정 0063-1).
        for (let guard = 0; guard < 40 && (await storedRoom(code)).phase !== phase; guard += 1) await closePhase(code);
        await waitAll(phase);
      };
      const alive = (dead: ReadonlySet<number>): SeatedActor[] => actors.filter((a) => !dead.has(a.seat));
      const dead = new Set<number>();
      const bySeat = [...actors].sort((a, b) => a.seat - b.seat);

      // 누가 그날 무엇을 던졌는지(프레임 검사의 기대값). 일차 → seat → 값. 값을 바꾼 사람은 두 값을 모두 기록한다(그 소켓이 받는 me.verdictVote 는 이 집합 안이다).
      const pressed = new Map<number, Set<number>>(); // 토론 끝내기를 누른 좌석
      const rejectedBy = new Map<number, number>(); // 기본판에서 꺼진 주장·귓속말을 보내 오류 한 프레임씩 받은 좌석 → 받은 수
      const verdictEver = new Map<number, Map<number, Set<boolean>>>(); // 찬반을 던진 좌석 → 보낸 값들
      const verdictFinal = new Map<number, Map<number, boolean>>();
      const byDay = <T,>(map: Map<number, T>, day: number, make: () => T): T => {
        const got = map.get(day) ?? make();
        map.set(day, got);
        return got;
      };

      /** 토론 끝내기: 산 사람 전원이 누르면 찬반으로 넘어간다. 누를 때마다 모든 소켓의 day.endCount 가 같고 me.endDiscussion 은 누른 본인에게만 있다. */
      const pressEnd = async (who: SeatedActor[]): Promise<void> => {
        await openDiscussionSkip(code);
        const day = dayNow();
        const mine = byDay(pressed, day, () => new Set<number>());
        for (const [i, a] of who.entries()) {
          mine.add(a.seat);
          await act(a, { t: "endDiscussion", on: true });
          for (const sock of socks) await settle(sock, mark(sock));
          if (i === who.length - 1) break; // 마지막 표는 단계를 넘긴다 — 아래에서 확인
          const views = actors.map((x) => lastViewOf(x.sock));
          expect(new Set(views.map((v) => v.day?.endCount)).size).toBe(1);
          expect(views[0]!.day?.endCount).toBe(i + 1);
          for (const [j, v] of views.entries()) expect(Object.hasOwn(v.me, "endDiscussion")).toBe(mine.has(actors[j]!.seat));
        }
        // 마지막 동의가 마감을 당겨 단계를 넘겼다(토론 → 찬반) — settle 이 이미 그 프레임을 읽었으므로 마지막 view 로 본다.
        for (const a of actors) expect(lastViewOf(a.sock).phase).toBe("verdict");
      };

      /**
       * 지목: 모두가 모두에게 공개다 — 던질 때마다 모든 소켓의 day.points 가 같은 목록이다.
       * 09.1-03: day.turn 이 있으면(순차 지목) 차례를 좌석 순으로 걸으며 voters 만 자기 차례에 던지고 나머지는 마감을 당겨 넘긴다(결정 0063-1).
       */
      const castPoints = async (targetOf: (a: SeatedActor) => number, voters: SeatedActor[]): Promise<void> => {
        const throwPoint = async (a: SeatedActor): Promise<void> => {
          await act(a, { t: "point", target: targetOf(a) });
          for (const sock of socks) await settle(sock, mark(sock));
          expect(new Set(actors.map((x) => JSON.stringify(lastViewOf(x.sock).day?.points))).size).toBe(1);
        };
        if (lastViewOf(actors[0]!.sock).day?.turn === undefined) {
          for (const a of voters) await throwPoint(a);
        } else {
          for (let guard = 0; guard < 40; guard += 1) {
            const view = lastViewOf(actors[0]!.sock);
            const turn = view.day?.turn;
            if (view.phase !== "nomination" || turn === undefined || turn.i >= turn.order.length) break;
            const seatNow = turn.i >= 0 && turn.doneAt === undefined ? turn.order[turn.i] : undefined;
            const voter = voters.find((a) => a.seat === seatNow);
            if (voter !== undefined) {
              await throwPoint(voter);
              continue;
            }
            const marks = socks.map((sock) => mark(sock));
            await closePhase(code);
            for (const [i, sock] of socks.entries()) await settle(sock, marks[i]!);
          }
        }
        const points = lastViewOf(actors[0]!.sock).day?.points ?? [];
        expect(points.map((l) => `${l.seat}>${l.target}`).sort().join(",")).toBe(voters.map((a) => `${a.seat}>${targetOf(a)}`).sort().join(","));
      };

      /**
       * 찬반(22-09 D-11·D-26): 던질 때마다 모든 소켓의 day.verdictCount{yes,no} 가 같은 값이고 던진 좌석(day.voted)은 없다. 첫 투표자는 한 번 값을 바꾼다 — 집계가 바뀌므로 번복도 전원에게 방송되고
       * 본인 소켓만 me.verdictVote 새 값을 받는다. 던지지 않은 소켓의 me 에는 verdictVote 키가 없다.
       */
      const castVerdicts = async (voters: SeatedActor[], agreeOf: (a: SeatedActor) => boolean, flipFirst: boolean): Promise<void> => {
        const day = dayNow();
        const ever = byDay(verdictEver, day, () => new Map<number, Set<boolean>>());
        const fin = byDay(verdictFinal, day, () => new Map<number, boolean>());
        const remember = (a: SeatedActor, value: boolean): void => {
          const set = ever.get(a.seat) ?? new Set<boolean>();
          set.add(value);
          ever.set(a.seat, set);
          fin.set(a.seat, value);
        };
        const [first, ...rest] = voters as [SeatedActor, ...SeatedActor[]];
        remember(first, agreeOf(first));
        expect(summary(await act(first, { t: "verdict", agree: agreeOf(first) }))).toBe("[state:verdict]");
        for (const sock of socks) await settle(sock, mark(sock));
        if (flipFirst) {
          const others = actors.filter((a) => a !== first);
          const marks = others.map((a) => mark(a.sock));
          remember(first, !agreeOf(first));
          const own = await act(first, { t: "verdict", agree: !agreeOf(first) });
          expect(summary(own)).toBe("[state:verdict]");
          expect((own[0] as Extract<ServerMessage, { t: "state" }>).view.me.verdictVote).toBe(!agreeOf(first));
          // 번복도 집계 수를 바꾸므로 나머지 모든 소켓(유령 포함)이 state 한 프레임을 받고, 그 프레임의 me 에는 첫 투표자의 값이 없다
          for (let i = 0; i < others.length; i += 1) {
            const got = await settle(others[i]!.sock, marks[i]!);
            expect(summary(got)).toBe("[state:verdict]");
            expect(Object.hasOwn((got[0] as Extract<ServerMessage, { t: "state" }>).view.me, "verdictVote")).toBe(fin.has(actors.find((x) => x.sock === others[i]!.sock)!.seat));
          }
          remember(first, agreeOf(first)); // 원래 값으로 되돌려 최종 값은 agreeOf 와 같다
          await act(first, { t: "verdict", agree: agreeOf(first) });
          for (const sock of socks) await settle(sock, mark(sock));
        }
        for (const a of rest) {
          remember(a, agreeOf(a));
          expect(summary(await act(a, { t: "verdict", agree: agreeOf(a) }))).toBe("[state:verdict]");
        }
        for (const sock of socks) await settle(sock, mark(sock));
        const views = actors.map((x) => lastViewOf(x.sock));
        // 모든 소켓의 day.verdictCount 가 같고 최종 값의 찬성·반대 수이며, 던진 좌석 목록(day.voted)은 어느 소켓에도 없다
        expect(new Set(views.map((v) => JSON.stringify(v.day?.verdictCount))).size).toBe(1);
        const finals = [...fin.values()];
        expect(JSON.stringify(views[0]!.day?.verdictCount)).toBe(JSON.stringify({ yes: finals.filter((x) => x).length, no: finals.filter((x) => !x).length }));
        for (const v of views) expect(Object.hasOwn(v.day ?? {}, "voted")).toBe(false);
        // 던진 본인에게만 값이 있고(최종 값), 던지지 않은 소켓(변론자·유령 포함)에는 키가 없다
        for (const [j, v] of views.entries()) {
          const a = actors[j]!;
          expect(Object.hasOwn(v.me, "verdictVote")).toBe(fin.has(a.seat));
          if (fin.has(a.seat)) expect(v.me.verdictVote).toBe(fin.get(a.seat));
        }
      };

      // ---------- 1일차: 낮 → 토론 끝내기 과반 → 찬반 → 지목 → 변론 → 처형 (22-09 새 낮 순서) ----------
      await advanceTo(code, socks, "discussion");
      // 직업 주장 대본(결정 0066-1): 마피아 A 가 citizen 을 걸었다가 police 로 바꾸고(말 바꿈), 시민 X 가 mafia 를 건다. 프레임 검사는 players[].badge 값이 이 대본의 값뿐임을 본다.
      // 기본판(결정 0072)에서는 주장·귓속말이 꺼져 있다: 같은 대본을 보내도 보낸 소켓만 오류 한 프레임(BAD_MESSAGE)을 받고, 어떤 프레임에도 players[].badge 가 없다. 켜지면 기존 대본 그대로다.
      const badgeScript = new Map<number, ReadonlySet<string>>(
        GAME_RULES.badge
          ? [
              [mafiaA.seat, new Set(["citizen", "police"])],
              [victimX.seat, new Set(["mafia"])],
            ]
          : [],
      );
      if (GAME_RULES.badge) {
        await act(mafiaA, { t: "badge", role: "citizen" });
        await act(victimX, { t: "badge", role: "mafia" });
        await pause(300); // 같은 사람의 주장 간격(250ms) 밖
        await act(mafiaA, { t: "badge", role: "police" });
        for (const sock of socks) await settle(sock, mark(sock));
        expect(lastViewOf(actors[0]!.sock).players.find((pl) => pl.seat === mafiaA.seat)?.badge).toBe("police");
      } else {
        const turnedAway = async (who: SeatedActor, msg: unknown): Promise<void> => {
          expect(`${who.seat}:${summary(await act(who, msg))}`).toBe(`${who.seat}:[error:BAD_MESSAGE]`);
          rejectedBy.set(who.seat, (rejectedBy.get(who.seat) ?? 0) + 1);
        };
        await turnedAway(mafiaA, { t: "badge", role: "citizen" });
        await turnedAway(victimX, { t: "badge", role: "mafia" });
        await pause(300);
        await turnedAway(mafiaA, { t: "badge", role: "police" });
        await turnedAway(victimX, { t: "whisper", to: police.seat, text: "비밀-OFF-CANARY" });
        for (const sock of socks) await settle(sock, mark(sock));
        for (const a of actors) expect(lastViewOf(a.sock).players.some((pl) => Object.hasOwn(pl, "badge") || Object.hasOwn(pl, "badgeSwapped"))).toBe(false);
      }
      await pressEnd(bySeat); // 6명 전원 동의 → 찬반
      for (const a of actors) expect(Object.hasOwn(lastViewOf(a.sock).day ?? {}, "candidate")).toBe(false); // 찬반에는 후보가 없다(D-11)
      const voters1 = alive(dead);
      await castVerdicts(voters1, (a) => a.seat !== voters1[1]!.seat, true); // 찬성 5 · 반대 1 → 통과
      await closeInto("nomination");
      await castPoints((a) => (a === mafiaA ? police.seat : mafiaA.seat), alive(dead));
      await closeInto("defense");
      expect(new Set(actors.map((a) => lastViewOf(a.sock).day?.candidate)).size).toBe(1);
      expect(lastViewOf(actors[0]!.sock).day?.candidate).toBe(mafiaA.seat);
      await act(mafiaA, chatMsg(mafiaA.sock, "저 아니에요"));
      await closeInto("execution");
      dead.add(mafiaA.seat);
      for (const a of actors) {
        const view = lastViewOf(a.sock);
        expect(`${view.day?.execution?.seat} ${Object.keys(view.day?.execution ?? {}).sort().join(",")}`).toBe(`${mafiaA.seat} seat`);
        expect(Object.hasOwn(view.day ?? {}, "verdict")).toBe(false); // 22-12: 찬반 결과 수는 와이어에 없다
        expect(view.players.find((p) => p.seat === mafiaA.seat)?.alive).toBe(false);
        expect(Object.hasOwn(view.me, "verdictVote")).toBe(false); // 처형 단계에서는 개인 값이 없다
      }

      // 1일차 밤: 마피아 B 가 X 를, 의사가 같은 X 를 지켜 아무도 죽지 않는다(마피아 1 vs 4 라 판은 이어진다)
      await advanceTo(code, socks, "night");
      await act(mafiaB, { t: "pick", target: victimX.seat });
      await act(doctor, { t: "pick", target: victimX.seat });
      await act(police, { t: "pick", target: mafiaB.seat });
      await advanceTo(code, socks, "morning");
      // 마피아 B 혼자 산 마피아라 B 의 선택이 곧 확정이고, 의사가 지켜 { saved: true } 만 공개된다(보호받은 사람은 싣지 않는다, 결정 0061-12).
      for (const a of actors) expect(JSON.stringify(lastViewOf(a.sock).day?.morning)).toBe('{"saved":true}');

      // ---------- 2일차: 찬반 통과 → 지목 최다 동률(처형 무효 밤) — 둘째 날 토론은 전날 끝내기 표 없이 시작한다 ----------
      await advanceTo(code, socks, "discussion");
      expect(dayNow()).toBe(2);
      for (const a of actors) expect(lastViewOf(a.sock).day?.endCount).toBe(0);
      for (const a of actors) expect(Object.hasOwn(lastViewOf(a.sock).me, "endDiscussion")).toBe(false);
      await advanceTo(code, socks, "verdict");
      const living2 = alive(dead).sort((a, b) => a.seat - b.seat);
      await castVerdicts(living2, () => true, false); // 찬반 통과 → 지목
      await closeInto("nomination");
      await castPoints((a) => living2[(living2.indexOf(a) + 1) % living2.length]!.seat, living2); // 모두 한 표씩 → 동률
      await closeInto("night");
      for (const a of actors) {
        const view = lastViewOf(a.sock);
        expect(JSON.stringify(view.day?.noExecution)).toBe(JSON.stringify({ reason: "tie" }));
      }
      await act(police, { t: "pick", target: mafiaB.seat }); // 마피아 B 는 고르지 않는다
      await advanceTo(code, socks, "morning");

      // ---------- 3일차: 찬반 → 지목 → 변론 → 후보 B(마지막 마피아) 처형 → 종료 ----------
      await advanceTo(code, socks, "verdict");
      expect(dayNow()).toBe(3);
      await castVerdicts(alive(dead), () => true, false);
      await closeInto("nomination");
      await castPoints((a) => (a === mafiaB ? police.seat : mafiaB.seat), alive(dead));
      await closeInto("defense");
      await act(mafiaB, chatMsg(mafiaB.sock, "한 번만 믿어 주세요"));
      await closeInto("execution");
      dead.add(mafiaB.seat);
      await advanceTo(code, socks, "ended");
      for (const sock of socks) await settle(sock, mark(sock));

      // ---------- 검사 ----------
      // 처형·종료까지 간 한 판에서도 world 프레임의 키·문자열이 허용 목록 안이고 산 사람 소켓에는 산 좌석만 갔다(06-08, 08-09).
      assertWorldFrames(socks);
      const preview = await exports.default.fetch(`http://x/api/rooms/${code}`);
      const previewText = await preview.text();
      for (const t of allTokens) expect(previewText.includes(t)).toBe(false);
      expect(previewText.includes("result")).toBe(false);

      const seen = {
        endMine: new Set<number>(),
        verdictMine: new Set<number>(),
        points: new Set<number>(),
        counted: new Set<number>(),
        verdict: new Set<number>(),
        noExec: new Set<number>(),
        result: new Set<number>(),
        execution: new Set<number>(),
      };
      let flipFrames = 0; // 값을 바꾼 사람 소켓이 받은 반대 값 프레임(찬반 마감 전 그 사람 소켓에만 간다)
      for (const a of actors) {
        let isDead = false;
        let endedSeen = false; // 이 소켓이 ended state 를 받은 뒤인가 — resultLog 는 그 뒤에만 온다(L35)
        let errorFrames = 0; // 이 소켓이 받은 오류 프레임 수 — 기본판의 꺼진 메시지를 보낸 소켓만 그 횟수만큼 받는다
        const logCounts = new Map<string, number>();
        for (const raw of collect(a.sock)) {
          // 남의 토큰은 어떤 프레임에도 없다
          for (const t of allTokens) expect(raw.includes(t)).toBe(false);
          const msg = JSON.parse(raw) as ServerMessage;
          // 시나리오의 모든 행동은 받아들여졌다. 단 기본판에서 꺼진 주장·귓속말을 보낸 소켓은 BAD_MESSAGE 오류를 보낸 횟수만큼 받는다.
          if (msg.t === "error") {
            expect(msg.code).toBe("BAD_MESSAGE");
            errorFrames += 1;
          }
          const paths = keyPaths(msg);
          for (const path of paths) {
            const key = path.slice(path.lastIndexOf(".") + 1);
            expect(FORBIDDEN_KEYS.includes(key)).toBe(false);
            if (key === "role" || key === "allies") expect(path).toBe(`.view.me.${key}`);
            // 서버 전용 키는 어디에도 없다. 같은 이름의 공개 와이어 필드 경로만 이유와 함께 허용한다 — 허용 목록은 받을 권리 조건으로만 넓힌다(결정 0060-3·4).
            expect(!ALLOWED_WIRE_PATHS.has(path) && SERVER_ONLY_KEYS.includes(key)).toBe(false);
            // 개인 값은 본인 경로 밖에 없다
            if (key === "verdictVote") expect(path).toBe(".view.me.verdictVote");
            if (key === "endDiscussion") expect(path).toBe(".view.me.endDiscussion");
            if (key === "phaseSkip") expect([".view.me.phaseSkip", ".view.phaseSkip"]).toContain(path);
            expect(key).not.toBe("phaseSkipVotes");
          }
          // 시상 칭호는 없다(결정 0089-20, D-19): 어느 소켓·어느 단계 프레임에도 awards 키가 0건(ended 포함).
          expect(`${msg.t}:${raw.includes('"awards"')}`).toBe(`${msg.t}:false`);
          // 결과 공개(11-03, L35·L36): 판 중 어떤 프레임에도 resultLog 가 없고, ended 뒤에는 키 집합이 정해진 프레임만 온다.
          expect(`${msg.t}:${raw.includes("resultLog") && !endedSeen}`).toBe(`${msg.t}:false`);
          if (msg.t === "resultLog") {
            expect(Object.keys(msg).sort().join(",")).toBe(RESULT_LOG_FRAME_KEYS);
            expect(msg.lines.length).toBeLessThanOrEqual(40);
            for (const line of msg.lines) expect(Object.keys(line).sort().join(",")).toBe(RESULT_LOG_LINE_KEYS[msg.part]);
            // 직업 단어는 ended 전용 집합의 경로에서만, 그리고 claim 부분에서만
            for (const [pth, value] of stringPaths(msg)) if (ROLE_WORDS.has(value)) expect(`${msg.part} ${pth} ${RESULT_LOG_ROLE_PATHS.has(pth) && (pth === ".part" || msg.part === "claim")}`).toBe(`${msg.part} ${pth} true`);
            logCounts.set(msg.part, (logCounts.get(msg.part) ?? 0) + 1);
          }
          if (msg.t === "state" && msg.view.phase === "ended") endedSeen = true;
          if (msg.t !== "state") continue;
          const v = msg.view;
          const day = v.day?.n ?? 0;
          if (v.players.find((pl) => pl.seat === a.seat)?.alive === false) isDead = true;
          for (const pl of v.players) {
            // 공개 주장(결정 0066-1): badge·badgeSwapped 는 대본에 있는 산 사람 줄에만, 값은 항상 대본의 값이다(실제 역할이 아니다).
            const scripted = badgeScript.get(pl.seat);
            // 대기실에는 선택 전 프레임도 있다. 시작한 뒤에는 대본에서 고른 옷만 판 내내 공개된다.
            if (v.phase !== "lobby" || pl.look !== undefined) expect(pl.look).toBe(dressScript.get(pl.seat));
            // 다시 하기 준비(11-08, D-12): ready 는 결과 단계에서 방장(늘 준비)의 줄에만 실린다 — 이 판은 아무도 준비 토글을 하지 않았다. 값은 true 뿐이고 신분과 무관하다.
            const readyKey = v.phase === "ended" && pl.isHost ? ["ready"] : [];
            const base = ["alive", "animal", "connected", "isHost", "nickname", "seat", ...readyKey, ...(pl.look !== undefined ? ["look"] : [])].sort();
            if (pl.badge === undefined) {
              expect(Object.keys(pl).sort()).toEqual(base);
              continue;
            }
            expect(pl.alive).toBe(true); // 탈락한 사람의 줄에는 주장이 없다
            expect(`${pl.seat}:${scripted !== undefined && scripted.has(pl.badge)}`).toBe(`${pl.seat}:true`);
            const swapKeys = pl.badgeSwapped === true ? ["badgeSwapped"] : [];
            expect(Object.keys(pl).sort()).toEqual([...base, "badge", ...swapKeys].sort());
            if (pl.badgeSwapped === true) expect(`${pl.seat}:${pl.badge}`).toBe(`${mafiaA.seat}:police`);
          }
          const has = (prefix: string): boolean => paths.some((pth) => pth === prefix || pth.startsWith(`${prefix}.`) || pth.startsWith(`${prefix}[]`));

          // 역할 값 문자열은 허용 경로에만 — 처형자 A 의 직업도 ended 전에는 살아 있는 소켓에 오지 않는다. ended 에서만 결과 경로가 더해진다.
          const allowed = [...(isDead ? ROLE_PATHS_DEAD : ROLE_PATHS_ALIVE), ...(v.phase === "ended" ? [ROLE_PATH_ENDED] : [])];
          for (const [pth, value] of stringPaths(msg)) if (ROLE_WORDS.has(value)) expect(`${v.phase} ${pth} ${allowed.includes(pth)}`).toBe(`${v.phase} ${pth} true`);
          // 관전은 탈락한 뒤에만(결정 0021)
          expect(has(".view.spectate")).toBe(isDead);

          // result 는 ended 프레임에만
          expect(has(".view.result")).toBe(v.phase === "ended");
          if (v.phase === "ended") seen.result.add(a.seat);
          // 새 공개 키는 그 단계에만, 그리고 모두에게 같은 값일 때만 허용한다(위 라이브 검사가 같은 시점 모든 소켓의 값이 같음을 본다)
          expect(has(".view.day.endCount")).toBe(v.phase === "discussion"); // 개수만 — 누가 눌렀는지는 없다
          expect(has(".view.day.points")).toBe(v.phase === "nomination"); // 지목은 중에도 모두에게 공개(결정 0060-3)
          expect(has(".view.day.voted")).toBe(false); // 던진 좌석은 어느 단계에도 싣지 않는다(D-26 — 좌석과 수가 함께 보이면 첫 투표자의 표가 추론된다)
          // 찬반 집계 수(D-11·D-26): 찬반 단계에만, 모두에게 같은 값(위 라이브 검사)이고 키는 yes·no 둘뿐이다. 서버 전용 이름과 겹치지 않아 별도 허용 경로가 필요 없다(공개 수일 뿐 개인 표가 아니다).
          expect(has(".view.day.verdictCount")).toBe(v.phase === "verdict");
          if (v.phase === "verdict") expect(Object.keys(v.day!.verdictCount!).sort()).toEqual(["no", "yes"]);
          expect(Object.hasOwn(v.day ?? {}, "verdict")).toBe(false); // 찬반 결과 수는 와이어에 없다(22-12 D-14) — 진행 중 집계는 day.verdictCount 뿐
          expect(has(".view.day.candidate")).toBe(["defense", "execution"].includes(v.phase)); // 찬반에는 후보가 없다(D-11)
          expect(has(".view.day.execution")).toBe(v.phase === "execution");
          // 찬반 기록(day.ballots)은 어느 단계에도 없다(22-12 D-14). 유언 공개 값 day.execution.will 은 처형 단계에서만 있고 모든 소켓에 같다(T-22-26).
          expect(has(".view.day.ballots")).toBe(false);
          expect(has(".view.day.execution.will")).toBe(v.phase === "execution" && v.day!.execution!.will !== undefined);
          if (v.phase === "execution") expect(Object.keys(v.day!.execution!).every((k) => k === "seat" || k === "will")).toBe(true);
          // 지목 기록(day.voteLog)도 어느 단계에도 없다(22-12 D-14·D-25). day.points 는 지목 단계 동안만 있다.
          expect(has(".view.day.voteLog")).toBe(false);
          if (v.phase === "nomination" && (v.day?.points?.length ?? 0) > 0) seen.points.add(a.seat);
          if (v.phase === "verdict" && v.day!.verdictCount!.yes + v.day!.verdictCount!.no > 0) seen.counted.add(a.seat);
          if (v.phase === "execution") {
            seen.execution.add(a.seat);
            seen.verdict.add(a.seat);
          }
          // 처형 무효 이유는 처형 무효로 온 밤(2일차)에만, 키는 reason 하나(22-09: 찬반 부결·동점·0표 모두 이 키로 온다).
          const wantNoExecution = v.phase === "night" && day === 2;
          expect(has(".view.day.noExecution")).toBe(wantNoExecution);
          if (wantNoExecution) {
            expect(Object.keys(v.day!.noExecution!)).toEqual(["reason"]);
            seen.noExec.add(a.seat);
          }
          // 본인 값: 본인이 던진 값만, 그 단계에서만, 생존 중에만 — 남의 값은 어떤 키로도 없다
          if (v.me.verdictVote !== undefined) {
            expect(v.phase).toBe("verdict");
            expect(isDead).toBe(false);
            expect(verdictEver.get(day)?.get(a.seat)?.has(v.me.verdictVote)).toBe(true);
            seen.verdictMine.add(a.seat);
            if (v.me.verdictVote !== verdictFinal.get(day)?.get(a.seat)) flipFrames += 1;
          }
          if (v.me.endDiscussion !== undefined) {
            expect(v.phase).toBe("discussion");
            expect(isDead).toBe(false);
            expect(v.me.endDiscussion).toBe(true);
            expect(pressed.get(day)?.has(a.seat)).toBe(true);
            seen.endMine.add(a.seat);
          }
        }
        expect(`${a.seat}:${errorFrames}`).toBe(`${a.seat}:${rejectedBy.get(a.seat) ?? 0}`);
        // 시민·경찰·의사·마피아·유령 누구든 ended 뒤 다섯 부분을 이 순서로 받았다(L36). 판 중에는 위 검사가 0건을 본다(L35).
        expect([...logCounts.keys()].join(",")).toBe("mafia,ghost,whisper,claim");
      }

      // 받을 사람은 실제로 받았다 — 아무도 못 받는 검사가 되지 않게.
      const everyone = bySeat.map((a) => a.seat);
      // 마지막 동의는 곧장 찬반으로 넘어간다. 앞서 동의한 사람만 본인 표시가 있는 토론 프레임을 받는다.
      expect([...seen.endMine].sort()).toEqual(bySeat.slice(0, -1).map((a) => a.seat));
      expect([...seen.points].sort()).toEqual(everyone);
      expect([...seen.counted].sort()).toEqual(everyone);
      expect([...seen.verdict].sort()).toEqual(everyone);
      expect([...seen.noExec].sort()).toEqual(everyone);
      expect([...seen.result].sort()).toEqual(everyone);
      expect([...seen.execution].sort()).toEqual(everyone);
      expect(seen.verdictMine.size).toBeGreaterThanOrEqual(6); // 1일차 투표자 6명 모두가 자기 값을 받았다
      expect(flipFrames).toBeGreaterThanOrEqual(1); // 값을 바꾼 프레임을 실제로 하나 이상 봤다(그 소켓만)

      // 종료: 모든 소켓의 result 가 같고, 요약에 1일차 의사가 지킨 밤과 2일차 동률이 있다.
      const results = actors.map((a) => lastViewOf(a.sock).result);
      expect(new Set(results.map((r) => JSON.stringify(r))).size).toBe(1);
      const result = results[0]!;
      expect(result.winner).toBe("citizenWin");
      expect(result.seats).toEqual(bySeat.map((a) => ({ seat: a.seat, job: a.role })));
      // result 키는 seats·summary·winner 셋뿐이다(시상 없음, D-19)
      expect(Object.keys(result).sort().join(",")).toBe("seats,summary,winner");
      // 재접속(hello)해도 같은 값이다 — 산 사람과 탈락자 한 명씩
      for (const a of [actors.find((x) => !dead.has(x.seat))!, actors.find((x) => dead.has(x.seat))!]) {
        const again = await connect(code);
        const first = await hello(again, a.token);
        expect(JSON.stringify(first.view.result)).toBe(JSON.stringify(result));
        again.ws.close();
      }
      const row = (n: number) => result.summary.find((r) => r.n === n);
      expect(row(1)?.exec).toEqual({ yes: 5, no: 1, passed: true, candidate: mafiaA.seat });
      expect(row(1)?.night).toEqual({ target: victimX.seat, died: false });
      expect(row(2)?.exec).toEqual({ yes: 5, no: 0, passed: true }); // 찬반은 통과했고 지목이 동률이라 후보가 없다(22-09)
      expect(row(3)?.exec).toEqual({ yes: 5, no: 0, passed: true, candidate: mafiaB.seat });
    },
  );
});

describe("테스트 방 봇 투표 설정은 손님·게임 중 프레임에 새지 않는다 (P-13, T-04-45)", () => {
  it("방장이 설정을 바꾸고 판을 시작해 투표 단계까지 가는 동안 손님이 받은 모든 프레임에 testBotVote 키가 없다", { timeout: 30_000 }, async () => {
    const r = await seat(1, 0, { testMode: true });
    const guest = r.guests[0]!.sock;
    // 시작 최소 인원(4명)을 봇 둘로 채운다.
    send(r.host, { t: "testBots", count: 2 });
    for (const sock of [r.host, guest]) await nextFrame(sock, (m) => m.t === "state" && m.view.players.length === 4);
    for (const sock of [r.host, guest]) await flush(sock);
    const guestFrom = mark(guest);
    send(r.host, { t: "testBotVote", exec: "no", pick: "host" });
    const own = await nextFrame(r.host, (m) => m.t === "state");
    // 방장은 대기실 view 에서만 받는다
    expect(own.t === "state" && JSON.stringify(own.view.me.testBotVote)).toBe('{"exec":"no","pick":"host"}');
    expect(summary(await settle(guest, guestFrom))).toBe("[]");
    send(r.host, { t: "start" });
    for (const sock of [r.host, guest]) await nextFrame(sock, (m) => m.t === "state" && m.view.phase === "assigning");
    await advanceTo(r.code, [r.host, guest], "nomination");
    for (const sock of [r.host, guest]) await flush(sock);
    // 손님이 받은 모든 프레임의 모든 경로 키 이름에 testBotVote 가 없다(허용 경로 목록은 넓히지 않는다)
    for (const raw of collect(guest)) {
      expect(keyPaths(JSON.parse(raw)).some((path) => path.endsWith(".testBotVote"))).toBe(false);
    }
    // 방장도 게임 중 프레임에는 키가 없다(대기실 view 에서만)
    const hostViews = collect(r.host).map((raw) => JSON.parse(raw) as ServerMessage);
    for (const m of hostViews) {
      if (m.t === "state" && m.view.phase !== "lobby") expect(Object.hasOwn(m.view.me, "testBotVote")).toBe(false);
    }
  });
});

describe("아침 카드 프레임은 허용 키 목록 안이다 (09-14, MORN-02, 결정 0061-11)", () => {
  it("유언·쪽지 카드를 받은 모든 소켓의 chat 프레임 키는 CHAT_KEY_PATHS, 재접속 chatLog 줄 키는 CHATLOG_KEY_PATHS 안이고 k 값은 will·note 뿐이다", async () => {
    const g = await startedGame("night");
    const v = withRole(g, "citizen")[0]!;
    await editRoom(g.code, (room) => mapPlayers(room, (p) => (p.seat === v.seat ? { ...p, will: "유언" } : p)));
    const mafias = withRole(g, "mafia");
    for (const m of mafias) pickAs(m, v.seat);
    for (const a of g.actors) await settle(a.sock, mark(a.sock));
    send(mafias[0]!.sock, { t: "note", text: "쪽지" });
    for (const a of g.actors) await settle(a.sock, mark(a.sock));
    const marks = g.socks.map((s) => mark(s));
    await advanceTo(g.code, g.socks, "morning");
    let cards = 0;
    for (let i = 0; i < g.socks.length; i += 1) {
      for (const msg of await settle(g.socks[i]!, marks[i]!)) {
        if (msg.t !== "chat") continue;
        cards += 1;
        for (const pth of keyPaths(msg)) expect(`${pth}:${CHAT_KEY_PATHS.has(pth)}`).toBe(`${pth}:true`);
        // 이 시나리오에는 귓속말이 없다 — 카드 두 종류만 나온다. 허용 값 집합 선언은 CHAT_KIND_VALUES 가 한다.
        expect(["will", "note"].includes(String(msg.k)) && CHAT_KIND_VALUES.has(String(msg.k))).toBe(true);
      }
    }
    expect(cards).toBe(g.socks.length * 2);
    const again = await connect(g.code);
    send(again, { t: "hello", token: g.actors[0]!.token });
    const logFrame = (await nextFrame(again, (m) => m.t === "chatLog")) as Extract<ServerMessage, { t: "chatLog" }>;
    for (const pth of keyPaths(logFrame)) expect(`${pth}:${CHATLOG_KEY_PATHS.has(pth)}`).toBe(`${pth}:true`);
  }, 40_000);
});

// ---- 신분 행렬·유언 canary (09-16, WILL-01, NIGHT-12, 결정 0061-7·9·10·12·14, L7·L8·L11) ----
// 허용 경로는 새로 더하지 않았다: me.will(본인·산 사람), me.note·nightTally·nightSure(밤의 산 마피아)는 아래에서 받을 권리 조건과 함께 단언한다(0061-7·9·10·12).
// 아침 카드 경로는 앞 describe 의 CHAT_KEY_PATHS·CHATLOG_KEY_PATHS 가 이미 가진 ".k" 뿐이다(0061-11·14).
describe("신분 여섯 × 유언·쪽지 canary 행렬 (WILL-01, NIGHT-12, L7·L8·L11)", () => {
  const NOTE = "NOTE-CANARY";
  type Seated6 = SeatedActor;

  it("유언은 본인 프레임에만, 쪽지·집계는 밤의 산 마피아에게만, 죽은 뒤 유언·쪽지는 카드 줄로만 나온다", async () => {
    const g = await startedGame("discussion");
    const [v, ghostC] = withRole(g, "citizen") as [Seated6, Seated6];
    const mafias = withRole(g, "mafia");
    const bySeat = new Map(g.actors.map((a) => [a.seat, a]));

    // 판 시작(낮)에 여섯 명이 각자 유언을 남긴다.
    for (const a of g.actors) send(a.sock, { t: "will", text: `CANARY-${a.seat}` });
    for (const a of g.actors) await settle(a.sock, mark(a.sock));
    // 시민 하나는 밤 전에 이미 유령이다(유령 소켓의 쪽지 누설 검사). 저장 편집이라 카드는 없다.
    await ghostsOf(g, [ghostC.seat]);
    await advanceTo(g.code, g.socks, "night");
    for (const a of g.actors) await settle(a.sock, mark(a.sock));
    // 마피아 전원이 V 를 고르면 확정, 이어서 쪽지.
    for (const m of mafias) pickAs(m, v.seat);
    for (const a of g.actors) await settle(a.sock, mark(a.sock));
    send(mafias[0]!.sock, { t: "note", text: NOTE });
    for (const a of g.actors) await settle(a.sock, mark(a.sock));
    // 쪽지 뒤에 경찰·의사가 고르면 그들 소켓이 새 state 를 받는다 — 쪽지가 그 view 에 섞이면 여기서 드러난다(의사는 V 가 아닌 사람을 지킨다).
    pickAs(withRole(g, "police")[0]!, mafias[1]!.seat);
    pickAs(withRole(g, "doctor")[0]!, mafias[0]!.seat);
    for (const a of g.actors) await settle(a.sock, mark(a.sock));
    const beforeMorning = g.socks.map((sock) => mark(sock));

    /** 이 소켓 주인(a)이 받을 권리 없는 유언·쪽지 글이 프레임에 있으면 설명 한 줄씩. cards 가 true 면 V 의 유언·쪽지 카드 줄은 허용한다. */
    const violations = (a: Seated6, msgs: ServerMessage[], cards: boolean): string[] => {
      const out: string[] = [];
      const isCard = (m: { k?: string; seat: number; text: string }): boolean =>
        cards && m.seat === v.seat && ((m.k === "will" && m.text === `CANARY-${v.seat}`) || (m.k === "note" && m.text === NOTE));
      for (const msg of msgs) {
        const units: Array<{ k?: string; seat: number; text: string } | ServerMessage> = msg.t === "chatLog" ? msg.lines : [msg];
        for (const unit of units) {
          const json = JSON.stringify(unit);
          const hasForeign = [...bySeat.keys()].some((sn) => sn !== a.seat && json.includes(`CANARY-${sn}`));
          const hasNote = json.includes(NOTE);
          if (!hasForeign && !hasNote) continue;
          const asLine = unit as { t?: string; k?: string; seat: number; text: string };
          const card = (asLine.t === undefined || asLine.t === "chat") && isCard(asLine);
          const ownNote = msg.t === "state" && msg.view.phase === "night" && msg.view.me.note === NOTE && a.role === "mafia" && !hasForeign;
          if (!card && !ownNote) out.push(`${a.role}#${a.seat} ${msg.t}: ${json.slice(0, 120)}`);
        }
      }
      return out;
    };

    // ---- 밤(아침 전) ----
    for (const a of g.actors) {
      const i = g.actors.indexOf(a);
      const msgs = framesOf(a.sock).slice(0, beforeMorning[i]!);
      expect(violations(a, msgs, false).join("\n")).toBe("");
    }
    for (const m of mafias) {
      const i = g.actors.indexOf(m);
      expect(framesOf(m.sock).slice(0, beforeMorning[i]!).some((x) => x.t === "state" && x.view.me.note === NOTE)).toBe(true);
    }

    // ---- 아침 ----
    await advanceTo(g.code, g.socks, "morning");
    for (const a of g.actors) await settle(a.sock, mark(a.sock));
    // 새 소켓 재접속(chatLog 의 카드 줄도 같은 규칙).
    const again = await connect(g.code);
    const citizenAgain = g.actors.find((a) => a.role === "doctor")!;
    send(again, { t: "hello", token: citizenAgain.token });
    await nextFrame(again, (m) => m.t === "chatLog");
    await settle(again, 0);
    expect(violations(citizenAgain, framesOf(again), true).join("\n")).toBe("");

    const allFrames = g.actors.map((a) => framesOf(a.sock));
    for (const a of g.actors) {
      const i = g.actors.indexOf(a);
      expect(violations(a, allFrames[i]!, true).join("\n")).toBe("");
      const post = allFrames[i]!.slice(beforeMorning[i]!);
      const cards = post.filter((x): x is Extract<ServerMessage, { t: "chat" }> => x.t === "chat" && x.k !== undefined);
      expect(cards.map((c) => `${c.ch}/${c.k}/${c.seat}/${c.text}`).join("|")).toBe(`all/will/${v.seat}/CANARY-${v.seat}|all/note/${v.seat}/${NOTE}`);
    }

    // ---- 모든 실제 프레임의 경로: 받을 권리 조건 ----
    const sawWill = new Set<number>();
    for (const a of g.actors) {
      let phase = "";
      let alive = true;
      for (const msg of allFrames[g.actors.indexOf(a)]!) {
        for (const pth of keyPaths(msg)) {
          // 서버 전용 키(nightNote 포함)는 어떤 프레임에도 없다. 공개 와이어와 이름이 겹치는 경로는 허용 목록(ALLOWED_WIRE_PATHS)에서만 뺀다.
          if (!ALLOWED_WIRE_PATHS.has(pth)) expect(SERVER_ONLY_KEYS.includes(pth.slice(pth.lastIndexOf(".") + 1))).toBe(false);
        }
        if (msg.t !== "state") continue;
        phase = msg.view.phase;
        alive = msg.view.players.find((p) => p.seat === a.seat)?.alive !== false;
        const me = msg.view.me;
        if (me.will !== undefined) {
          // me.will: 그 소켓 본인 유언, 산 본인에게만(0061-10).
          expect(`${a.seat}:${alive}:${String(me.will)}`).toBe(`${a.seat}:true:CANARY-${a.seat}`);
          sawWill.add(a.seat);
        }
        if (me.note !== undefined) {
          // me.note: 밤의 산 마피아 본인(0061-9·12).
          expect(`${a.role}/${alive}/${phase}`).toBe("mafia/true/night");
          expect(me.note).toBe(NOTE);
        }
        if (me.nightTally !== undefined || me.nightSure !== undefined) {
          // me.nightTally·nightSure: 밤의 산 마피아 본인(0061-7).
          expect(`${a.role}/${alive}/${phase}`).toBe("mafia/true/night");
        }
        if (msg.view.day?.chalk !== undefined) expect(phase === "night").toBe(false);
      }
    }
    // ---- L16 (09.1-05, UI-SPEC): V 의 유언 본문은 죽기 전에 V 본인의 me.will 밖 어느 프레임에도 없고, 죽을 때 all 채널 k:"will" 카드로만 나간다 ----
    const willBody = `CANARY-${v.seat}`;
    const l16: string[] = [];
    for (const a of g.actors) {
      const i = g.actors.indexOf(a);
      let cardCount = 0;
      for (const [idx, m] of allFrames[i]!.entries()) {
        if (!JSON.stringify(m).includes(willBody)) continue;
        const dead = idx >= beforeMorning[i]!;
        const isCard = m.t === "chat" && m.ch === "all" && m.k === "will" && m.seat === v.seat && m.text === willBody;
        const paths = m.t === "state" ? stringPaths(m).filter(([, value]) => value.includes(willBody)).map(([pth]) => pth) : [];
        const ownBeforeDeath = !dead && a === v && m.t === "state" && paths.length === 1 && paths[0] === ".view.me.will";
        if (isCard && dead) cardCount += 1;
        else if (!ownBeforeDeath) l16.push(`${a.role}#${a.seat} frame#${idx} dead=${dead} ${m.t}`);
      }
      if (cardCount !== 1) l16.push(`${a.role}#${a.seat} cards=${cardCount}`);
    }
    expect(l16.join("\n")).toBe("");

    // 여섯이 모두 저장 직후 자기 유언을 본인 view 로 받았다(죽기 전) — 시험이 아무것도 안 보는 것이 아님.
    expect([...sawWill].sort((p, q) => p - q).join(",")).toBe(g.actors.map((a) => a.seat).sort((p, q) => p - q).join(","));

    // 아침 state 의 day.chalk 와 day.morning 은 모든 소켓에서 같다.
    const morningViews = g.socks.map((sock) => lastViewOf(sock));
    expect(new Set(morningViews.map((x) => JSON.stringify([x.day?.chalk, x.day?.morning]))).size).toBe(1);
    expect(JSON.stringify(morningViews[0]!.day?.morning)).toBe(JSON.stringify({ eliminated: v.seat }));
  }, 120_000);
});

// ---- 순차 지목·탈락 직후 누설 (09.1-05, 결정 0063-1·0021·0037, UI-SPEC L12·L14·L15) ----
// 허용 목록(ALLOWED_WIRE_PATHS·ROLE_PATHS_*)은 초록을 만들려고 넓히지 않았다. day.turn 은 좌석·시각만 싣는 공개 정보이고, pickTurn 은 SERVER_ONLY_KEYS 에 있다.

/** 모든 소켓이 차례를 걸을 수 있도록 지목 상태에서 지금 차례 주인의 좌석(없으면 undefined). */
const turnOwnerOf = (turn: { order: number[]; i: number; doneAt?: number }): number | undefined =>
  turn.i >= 0 && turn.i < turn.order.length && turn.doneAt === undefined ? turn.order[turn.i] : undefined;

/** 지목 단계 state 프레임 열. 시각은 방마다 절대값이 달라 그 프레임의 마감(view.phaseEndsAt) 기준 상대값으로만 싣는다(차례 중 endsAt 은 마감과 같다, 확정 뒤 endsAt 은 값이 있다는 사실만). */
function nominationColumn(sock: TestSocket): string[] {
  const out: string[] = [];
  for (const m of framesOf(sock)) {
    if (m.t !== "state" || m.view.phase !== "nomination") continue;
    const turn = m.view.day!.turn!;
    const end = m.view.phaseEndsAt!;
    out.push(
      JSON.stringify({
        turn: {
          order: turn.order,
          i: turn.i,
          skip: turn.skip ?? null,
          endsAt: turn.endsAt === undefined ? null : turn.doneAt === undefined ? turn.endsAt - end : "set",
          doneAt: turn.doneAt === undefined ? null : turn.doneAt - end,
        },
        points: m.view.day!.points,
      }),
    );
  }
  return out;
}

/** 지목 단계를 걷는다: order 의 pickIdx 번째 차례 주인은 다음 사람을 지목하고 나머지 차례는 마감으로 기권시킨다. 끝나면 모든 소켓을 flush 한다. */
async function walkNomination(g: Game, pickIdx: ReadonlySet<number>): Promise<void> {
  for (let guard = 0; guard < 60; guard += 1) {
    const room = await storedRoom(g.code);
    const turn = room.pickTurn;
    if (room.phase !== "nomination" || turn === undefined) break;
    const owner = turnOwnerOf(turn);
    if (owner !== undefined && pickIdx.has(turn.i)) {
      const who = g.actors.find((a) => a.seat === owner)!;
      const marks = g.actors.map((a) => mark(a.sock));
      send(who.sock, { t: "point", target: turn.order[(turn.i + 1) % turn.order.length] });
      for (const [i, a] of g.actors.entries()) await settle(a.sock, marks[i]!);
      continue;
    }
    await closePhase(g.code);
  }
  for (const sock of g.socks) await settle(sock, mark(sock));
}

// 기본판(결정 0072)에서 꺼짐 — 판 규칙의 pickTurn 을 켜면 다시 돈다. 꺼진 상태의 키 검사는 파일 끝의 기본판 describe 가 본다.
describe.skipIf(!GAME_RULES.pickTurn)("지목 차례는 역할의 함수가 아니다 (L14, 결정 0063-1)", () => {
  const TABLES: Record<"a" | "b", RoleId[]> = {
    a: ["mafia", "mafia", "police", "doctor", "citizen", "citizen"],
    b: ["citizen", "police", "mafia", "citizen", "mafia", "doctor"],
  };

  /** 6명 판을 지목 모이기에서 시작해 역할만 table 로 고치고 같은 행동으로 걷는다. 소켓마다 지목 단계 열과 저장된 역할 배정을 돌려준다. */
  async function play(table: RoleId[]): Promise<{ columns: string[][]; roles: string }> {
    const g = await startedGame("nomination");
    await editRoom(g.code, (room) => {
      const seats = (room.players as Array<{ seat: number }>).map((p) => p.seat).sort((p, q) => p - q);
      return mapPlayers(room, (p) => ({ ...p, role: table[seats.indexOf(p.seat as number)] }));
    });
    const roles = (await storedRoom(g.code)).players.map((p) => p.role).join(",");
    await walkNomination(g, new Set([0, 2, 3]));
    return { columns: g.socks.map((sock) => nominationColumn(sock)), roles };
  }

  it("역할 배정만 다른 두 판을 같은 행동으로 진행하면 소켓마다 지목 차례 프레임 열이 같고, 한 판 안의 모든 소켓이 같은 열을 받는다", { timeout: 60_000 }, async () => {
    const a = await play(TABLES.a);
    const b = await play(TABLES.b);
    expect(a.roles).not.toBe(b.roles);
    // 시험이 아무것도 안 보는 것이 아님: 모이기·차례·기권·확정·끝 알림을 지나며 열이 길다.
    expect(a.columns[0]!.length).toBeGreaterThan(10);
    expect(a.columns[0]!.some((f) => f.includes('"skip":true'))).toBe(true);
    expect(a.columns[0]!.some((f) => /"seat":\d+,"target":\d+/.test(f))).toBe(true);
    for (const col of a.columns) expect(col.join("\n")).toBe(a.columns[0]!.join("\n"));
    for (const col of b.columns) expect(col.join("\n")).toBe(b.columns[0]!.join("\n"));
    for (const [k, col] of a.columns.entries()) expect(`${k}:${col.join("\n")}`).toBe(`${k}:${b.columns[k]!.join("\n")}`);
  });
});

// 기본판(결정 0072)에서 꺼짐 — 판 규칙의 pickTurn 을 켜면 다시 돈다.
describe.skipIf(!GAME_RULES.pickTurn)("차례 아닌 지목은 보낸 사람에게만 (L15, 결정 0063-1)", () => {
  it("지목 단계 내내(모이기·차례·확정 뒤·끝 알림) 차례 아닌 산 사람·유령의 point 는 보낸 소켓에만 오류+state 가 가고 다른 소켓은 프레임 0, 저장 상태는 그대로다", { timeout: 90_000 }, async () => {
    const g = await startedGame("discussion");
    const ghost = withRole(g, "citizen")[0]!;
    await ghostsOf(g, [ghost.seat]);
    await advanceTo(g.code, g.socks, "nomination");
    for (const sock of g.socks) await settle(sock, mark(sock));
    const living = g.actors.filter((a) => a !== ghost);

    let sent = 0;
    /** 이 순간 차례 주인이 아닌 모두가 차례로 point 를 보낸다. */
    const probe = async (): Promise<void> => {
      const room = await storedRoom(g.code);
      const owner = turnOwnerOf(room.pickTurn!);
      const snapshot = JSON.stringify([room.players, room.pickTurn, room.phaseEndsAt]);
      for (const a of g.actors) {
        if (a.seat === owner) continue;
        const marks = g.actors.map((x) => mark(x.sock));
        send(a.sock, { t: "point", target: living.find((x) => x.seat !== a.seat)!.seat });
        sent += 1;
        for (const [i, x] of g.actors.entries()) {
          const frames = summary(await settle(x.sock, marks[i]!));
          if (x === a) expect(`${a.seat}:${frames}`).toMatch(/^\d+:\[error:(WRONG_PHASE|BAD_MESSAGE),state:nomination\]$/);
          else expect(`${x.seat}:${frames}`).toBe(`${x.seat}:[]`);
        }
      }
      const after = await storedRoom(g.code);
      expect(JSON.stringify([after.players, after.pickTurn, after.phaseEndsAt])).toBe(snapshot);
    };

    await probe(); // 모이기
    for (let guard = 0; guard < 40; guard += 1) {
      const room = await storedRoom(g.code);
      const turn = room.pickTurn;
      if (room.phase !== "nomination" || turn === undefined) break;
      const owner = turnOwnerOf(turn);
      if (owner !== undefined && turn.i % 2 === 0) {
        const who = g.actors.find((a) => a.seat === owner)!;
        const marks = g.actors.map((a) => mark(a.sock));
        send(who.sock, { t: "point", target: living.find((x) => x.seat !== owner)!.seat });
        for (const [i, a] of g.actors.entries()) await settle(a.sock, marks[i]!);
        await probe(); // 확정 뒤 사이 구간 — 방금 지목한 사람의 재전송도 차례 아님이다
        continue;
      }
      await closePhase(g.code);
      for (const sock of g.socks) await settle(sock, mark(sock));
      if ((await storedRoom(g.code)).phase === "nomination") await probe();
    }
    expect(sent).toBeGreaterThanOrEqual(30);
    // 서버 전용 차례 키 pickTurn 은 어떤 프레임의 어떤 경로에도 없다.
    for (const sock of g.socks) {
      for (const m of framesOf(sock)) for (const pth of keyPaths(m)) expect(`${pth}:${pth.endsWith(".pickTurn")}`).toBe(`${pth}:false`);
    }
  });
});

describe("탈락 직후 산 사람 (L12, 결정 0021·0037)", () => {
  /** 산 사람 소켓 프레임에서 역할 값 문자열이 ROLE_PATHS_ALIVE 밖에 있거나 `.job` 키 경로가 있으면 설명 한 줄씩. */
  const jobLeaks = (msgs: ServerMessage[]): string[] => {
    const out: string[] = [];
    for (const m of msgs) {
      for (const [pth, value] of stringPaths(m)) if (ROLE_WORDS.has(value) && !ROLE_PATHS_ALIVE.includes(pth)) out.push(`${m.t} ${pth}=${value}`);
      for (const pth of keyPaths(m)) if (pth.endsWith(".job")) out.push(`${m.t} ${pth}`);
    }
    return out;
  };

  /** 한 산 사람이 새 소켓으로 다시 붙은 첫 state·chatLog. */
  const reconnectFrames = async (code: string, who: SeatedActor): Promise<ServerMessage[]> => {
    const again = await connect(code);
    send(again, { t: "hello", token: who.token });
    await nextFrame(again, (m) => m.t === "chatLog");
    await settle(again, mark(again));
    return framesOf(again);
  };

  it("처형 전환(찬반 → 지목 → 변론 → 처형) 때 산 사람 소켓 프레임과 직후 재접속 스냅샷에 탈락자의 직업이 없다", { timeout: 90_000 }, async () => {
    const g = await startedGame("nomination"); // 찬반은 advanceTo 가 산 사람 전원 찬성으로 통과시킨다(22-09)
    const victim = withRole(g, "citizen")[0]!;
    const living = g.actors.filter((a) => a !== victim);
    const from = g.actors.map((a) => mark(a.sock));
    await pointAll(g.code, g.actors, Object.fromEntries(living.map((a) => [a.seat, victim.seat])));
    for (let guard = 0; guard < 40 && (await storedRoom(g.code)).phase !== "execution"; guard += 1) await closePhase(g.code);
    for (const a of g.actors) await nextFrame(a.sock, phaseOf("execution"));
    for (const a of g.actors) await settle(a.sock, mark(a.sock));

    expect((await storedRoom(g.code)).players.find((p) => (p as unknown as { seat: number }).seat === victim.seat)!.alive).toBe(false);
    for (const a of living) {
      const frames = framesOf(a.sock).slice(from[g.actors.indexOf(a)]!);
      expect(frames.some((m) => m.t === "state" && m.view.phase === "execution")).toBe(true);
      expect(jobLeaks(frames).join("\n")).toBe("");
    }
    const again = await reconnectFrames(g.code, living[0]!);
    expect(again.some((m) => m.t === "state" && m.view.phase === "execution")).toBe(true);
    expect(jobLeaks(again).join("\n")).toBe("");
  });

  it("암살 아침 전환 때 산 사람 소켓 프레임과 직후 재접속 스냅샷에 탈락자의 직업이 없다", { timeout: 60_000 }, async () => {
    const g = await startedGame("night");
    const victim = withRole(g, "citizen")[0]!;
    for (const m of withRole(g, "mafia")) pickAs(m, victim.seat);
    for (const a of g.actors) await settle(a.sock, mark(a.sock));
    await advanceTo(g.code, g.socks, "morning");
    for (const a of g.actors) await settle(a.sock, mark(a.sock));

    expect((await storedRoom(g.code)).players.find((p) => (p as unknown as { seat: number }).seat === victim.seat)!.alive).toBe(false);
    const living = g.actors.filter((a) => a !== victim);
    for (const a of living) {
      const frames = framesOf(a.sock);
      expect(frames.some((m) => m.t === "state" && m.view.phase === "morning")).toBe(true);
      expect(jobLeaks(frames).join("\n")).toBe("");
    }
    const again = await reconnectFrames(g.code, living.find((a) => a.role !== "mafia")!);
    expect(again.some((m) => m.t === "state" && m.view.phase === "morning")).toBe(true);
    expect(jobLeaks(again).join("\n")).toBe("");
  });
});

// 기본판(결정 0072)에서 꺼짐 — 판 규칙의 runoff 를 켜면 다시 돈다.
describe.skipIf(!GAME_RULES.runoff)("동점 결선 프레임 전수 (결정 0066-4, L20·L24)", () => {
  it("결선 전 과정의 모든 소켓 프레임: 서버 전용 이름은 없고 새 경로는 RUNOFF_WIRE_PATHS 뿐이며 개인 선택은 본인 me.ballot 에만 있다", { timeout: 90_000 }, async () => {
    const g = await startedGame("nomination");
    const starts = g.socks.map((sock) => mark(sock));
    await pointAll(g.code, g.actors, { 0: 1, 1: 0, 2: 0, 3: 1, 4: 2 });
    const bySeat = Object.fromEntries(g.actors.map((a) => [a.seat, a]));
    await runoffAll(g.code, g.actors, { 2: 0, 3: 1, 4: 0 });
    for (const a of g.actors) await settle(a.sock, mark(a.sock));
    const wantBallot: Record<number, number | undefined> = { 2: 0, 3: 1, 4: 0 };
    g.actors.forEach((a, i) => {
      const frames = framesOf(a.sock).slice(starts[i]!);
      expect(bySeat[a.seat]).toBe(a);
      for (const msg of frames) {
        for (const path of keyPaths(msg)) {
          const key = path.slice(path.lastIndexOf(".") + 1);
          expect(SERVER_ONLY_KEYS.includes(key) && !ALLOWED_WIRE_PATHS.has(path)).toBe(false);
          if (path.startsWith(".view.day.runoff")) expect(RUNOFF_WIRE_PATHS.has(path)).toBe(true);
          if (key === "ballot") expect(path).toBe(".view.me.ballot");
        }
        if (msg.t !== "state") continue;
        const v = msg.view;
        expect(Object.hasOwn(v.day ?? {}, "runoff")).toBe(v.phase === "runoff");
        if (v.me.ballot !== undefined) {
          expect(v.phase).toBe("runoff");
          expect(v.me.ballot).toBe(wantBallot[a.seat]); // 남의 값이 아니라 본인이 던진 값
        }
        if (v.phase === "runoff") {
          const r = v.day!.runoff!;
          expect(Object.keys(r).sort().join(",")).toBe(r.step === 0 ? "cand,step" : r.step === 1 ? "cand,step,voted" : "cand,step,tally");
        }
      }
      // 던지지 않은 사람(후보·좌석 5)은 어느 프레임에도 me.ballot 이 없다
      if (wantBallot[a.seat] === undefined) {
        expect(frames.some((m) => m.t === "state" && m.view.me.ballot !== undefined)).toBe(false);
      }
    });
  });
});

describe("허용 경로 고정 (L24, 결정 0072·T-13-14)", () => {
  it("POLITICS_ALLOWED_PATHS 는 설정이 켜진 장치의 경로만이다 — 기본판에서는 하나도 없고(22-12), 모두 켜면 정확히 이 목록이다. 넓히려면 이유를 적고 이 기대값을 같이 고친다", () => {
    const allOff: Ruleset = { badge: false, whisper: false, pickTurn: false, runoff: false, showdown: false };
    expect([...politicsPathsFor(allOff)]).toEqual([]);
    expect([...POLITICS_ALLOWED_PATHS]).toEqual([...politicsPathsFor(GAME_RULES)]);
    const allOn: Ruleset = { badge: true, whisper: true, pickTurn: true, runoff: true, showdown: true };
    expect([...politicsPathsFor(allOn)]).toEqual([
      ".view.players[].badge",
      ".view.players[].badgeSwapped",
      ".to",
      ".lines[].to",
      ".view.me.ballot",
      ".view.me.whisperUsed",
      ".view.day.runoff.*",
      ".view.day.showdown.*",
    ]);
    const full = politicsPathsFor(allOn);
    expect(politicsAllowed(".view.day.showdown.points[].seat", full)).toBe(true);
    expect(politicsAllowed(".view.day.showdown", full)).toBe(true);
    expect(politicsAllowed(".view.day.showdownX", full)).toBe(false);
    expect(politicsAllowed(".view.day.verdict.passed", full)).toBe(false);
    expect(politicsAllowed(".view.day.ballots.yes", full)).toBe(false); // 22-12: 찬반 기록 경로는 어떤 규칙에서도 허용하지 않는다
  });

  it("장치가 모두 꺼진 규칙의 허용 경로는 꺼진 장치의 경로를 받아들이지 않는다", () => {
    const basic = politicsPathsFor({ badge: false, whisper: false, pickTurn: false, runoff: false, showdown: false });
    for (const path of [".view.players[].badge", ".view.players[].badgeSwapped", ".to", ".lines[].to", ".view.me.ballot", ".view.me.whisperUsed", ".view.day.runoff", ".view.day.runoff.step", ".view.day.showdown.i", ".view.day.verdict.last", ".view.day.ballots.yes"]) {
      expect(`${path}:${politicsAllowed(path, basic)}`).toBe(`${path}:false`);
    }
  });
});

// 기본판(결정 0072)에서 꺼짐 — 판 규칙의 showdown 을 켜면 다시 돈다.
describe.skipIf(!GAME_RULES.showdown)("마지막 3인 결전 프레임 전수 (결정 0066-5, L21·L24)", () => {
  it("결전 전 과정의 모든 소켓 프레임: 서버 전용 이름은 없고 새 경로는 POLITICS_ALLOWED_PATHS 뿐이며 개인 선택은 마감 전 본인 me.ballot 에만 있다", { timeout: 90_000 }, async () => {
    const g = await threeAliveGame();
    const starts = g.socks.map((sock) => mark(sock));
    await closePhase(g.code); // 낮 시작 발표 마감 → showdown
    const points: Record<number, number> = { 0: 2, 1: 2, 2: 0 };
    await showdownAll(g.code, g.actors, { words: { 0: "저는 아니에요", 1: "쟤가 수상해요" }, points });
    for (const a of g.actors) await settle(a.sock, mark(a.sock));
    g.actors.forEach((a, i) => {
      const frames = framesOf(a.sock).slice(starts[i]!);
      let sawWindow = false;
      for (const msg of frames) {
        for (const path of keyPaths(msg)) {
          const key = path.slice(path.lastIndexOf(".") + 1);
          expect(SERVER_ONLY_KEYS.includes(key) && !ALLOWED_WIRE_PATHS.has(path)).toBe(false);
          if (path.startsWith(".view.day.showdown")) expect(`${path}:${politicsAllowed(path)}`).toBe(`${path}:true`);
          if (key === "ballot") expect(path).toBe(".view.me.ballot");
        }
        if (msg.t !== "state") continue;
        const v = msg.view;
        expect(Object.hasOwn(v.day ?? {}, "showdown")).toBe(v.phase === "showdown");
        if (v.phase === "showdown") {
          const sd = v.day!.showdown!;
          if (sd.i === 3) {
            sawWindow = true;
            // 지목 창: 던진 좌석뿐 — 대상(target)이 어디에도 없고 points 키도 없다
            expect(JSON.stringify(msg)).not.toContain('"target"');
            expect(Object.hasOwn(sd, "points")).toBe(false);
          }
          if (sd.i === 4) expect(sd.points).toEqual([{ seat: 0, target: 2 }, { seat: 1, target: 2 }, { seat: 2, target: 0 }]);
        }
        if (v.me.ballot !== undefined) {
          expect(v.phase).toBe("showdown");
          expect(v.me.ballot).toBe(points[a.seat]); // 남의 값이 아니라 본인이 던진 값
        }
        expect(Object.hasOwn(v.day ?? {}, "verdict")).toBe(false); // 22-12: day.verdict(last 포함)가 없다 — 처형자 존재(day.execution)가 마지막 3인 처형도 알린다
      }
      expect(sawWindow).toBe(true);
      // 유령(좌석 3)은 어느 프레임에도 me.ballot 이 없다
      if (a.seat === 3) expect(frames.some((m) => m.t === "state" && m.view.me.ballot !== undefined)).toBe(false);
    });
  });
});

describe("아침 결과 허용 경로 (15-06, D-08, T-15-23; 22-06 에서 지운 키 포함)", () => {
  it("허용 목록 밖 키(morning.victim)와 지운 키(me.errand·me.record·day.evidence·morning.trace·morning.seen)는 위반으로 잡히고, 허용된 경로만 있는 view 는 통과한다", () => {
    const ok = { view: { day: { morning: { eliminated: 1 } } } };
    expect(fifteenViolations(keyPaths(ok))).toEqual([]);
    const bad = { view: { me: { errand: { places: [] }, record: [{ seat: 1 }] }, day: { evidence: { trace: "pin" }, morning: { victim: "mafia", trace: "pin", seen: { seat: 1 } } } } };
    expect(fifteenViolations(keyPaths(bad))).toEqual([
      ".view.me.errand",
      ".view.me.errand.places",
      ".view.me.record",
      ".view.me.record[].seat",
      ".view.day.evidence",
      ".view.day.evidence.trace",
      ".view.day.morning.victim",
      ".view.day.morning.trace",
      ".view.day.morning.seen",
      ".view.day.morning.seen.seat",
    ]);
    // 서버 전용 이름은 SERVER_ONLY_KEYS 검사가 마지막 키 이름으로 잡는다.
    expect(keyPaths({ view: { me: { errandNear: [1] } } }).filter((pth) => SERVER_ONLY_KEYS.includes(pth.slice(pth.lastIndexOf(".") + 1)))).toEqual([".view.me.errandNear"]);
    // 이름이 겹치는 기존 일지 키는 접두가 아니다.
    expect(fifteenViolations(keyPaths({ view: { me: { records: [{ n: 1, target: 2 }] } } }))).toEqual([]);
    for (const name of ["errandPlaces", "errandDone", "errandNear", "errandSeen", "errandTickAt", "nightPick"]) expect(SERVER_ONLY_KEYS.includes(name)).toBe(true);
  });
});

describe("방 연속성 프레임 전수 (D-14·D-17·D-18, L43)", () => {
  const frameKinds = (frames: ServerMessage[]): string[] => [...new Set(frames.map((m) => m.t))].sort();
  const noContinuityKeys = (frames: ServerMessage[]): void => {
    for (const msg of frames) {
      for (const path of keyPaths(msg)) {
        const key = path.slice(path.lastIndexOf(".") + 1);
        expect(SERVER_ONLY_KEYS.includes(key) && !ALLOWED_WIRE_PATHS.has(path)).toBe(false);
      }
      // ready·sat(11-08)는 준비·합류한 사람 줄에만, look 은 의상이 있는 사람 줄에만(시작 때 겹친 옷 풀기 D-01 뒤 기본 coat 를 지킨 사람은 키가 없다) 실리는 공개 표시라 같은 모양 비교에서 뺀다.
      const shape = (p: object): string => Object.keys(p).filter((k) => k !== "ready" && k !== "sat" && k !== "look").sort().join(",");
      if (msg.t === "state") for (const p of msg.view.players) expect(shape(p)).toBe(shape(msg.view.players[0]!));
    }
  };

  it("방장 이양·옛 방장 복귀·대기실 정리를 거친 판의 모든 소켓 프레임에 disconnectedAt·left 가 없고, 이양 순간 새 프레임 종류가 없다", { timeout: 60_000 }, async () => {
    const r = await seat(3, 0, { testMode: true });
    const [g1, g2, g3] = r.guests as [(typeof r.guests)[number], (typeof r.guests)[number], (typeof r.guests)[number]];
    const hostId = (await storedRoom(r.code)).players[0] as unknown as { id: string };
    const start = [g1, g2, g3].map((g) => mark(g.sock));
    // 방장·손님3 이 끊기고, 방장 이양 유예와 정리 시간을 넘긴 것처럼 저장값을 옮긴다.
    r.host.ws.close();
    g3.sock.ws.close();
    await until("두 끊김 기록", async () => (await storedRoom(r.code)).players.filter((p) => (p as unknown as { disconnectedAt?: number }).disconnectedAt !== undefined).length === 2);
    await editRoom(r.code, (room) => mapPlayers(room, (p) => (p.id === hostId.id
      ? { ...p, disconnectedAt: Date.now() - HOST_GRACE_MS - 1_000 }
      : p.seat === g3.seat ? { ...p, disconnectedAt: Date.now() - LOBBY_PRUNE_MS - 1_000 } : p)));
    expect(await runDurableObjectAlarm(env.ROOM.getByName(r.code))).toBe(true);
    await nextFrame(g1.sock, (m) => m.t === "state" && m.view.me.isHost);
    for (const g of [g1, g2]) await flush(g.sock);
    // 옛 방장이 돌아온다.
    const back = await connect(r.code);
    await hello(back, r.hostToken);
    await flush(back);
    for (const g of [g1, g2]) await flush(g.sock);
    const stored = (await storedRoom(r.code)).players as unknown as Array<{ seat: number; disconnectedAt?: number; left?: true }>;
    expect(stored.some((p) => p.seat === g3.seat)).toBe(false); // 정리로 지워졌다
    for (const [i, g] of [g1, g2].entries()) {
      const frames = framesOf(g.sock).slice(start[i]!);
      noContinuityKeys(frames);
      // 이양 때문에 생기는 새 프레임 종류는 없다: 이 구간의 모든 프레임은 state·snap·chatLog 같은 기존 종류다.
      expect(frameKinds(frames).filter((t) => !["state", "snap", "pong", "chatLog"].includes(t))).toEqual([]);
    }
    noContinuityKeys(framesOf(back));
  });

  it("결과 단계 leave: 남은 소켓의 모든 프레임에 left 가 없고 나간 사람은 connected false 로만 보인다", { timeout: 60_000 }, async () => {
    const g = await endedGame4();
    const leaver = g.actors.find((a) => a.seat !== 0)!;
    const stayers = g.actors.filter((a) => a !== leaver);
    const starts = stayers.map((a) => mark(a.sock));
    send(leaver.sock, { t: "leave" });
    for (const a of stayers) await nextFrame(a.sock, (m) => m.t === "state" && m.view.players.find((p) => p.seat === leaver.seat)?.connected === false);
    for (const a of stayers) await flush(a.sock);
    const rec = ((await storedRoom(g.code)).players as unknown as Array<{ seat: number; left?: true }>).find((p) => p.seat === leaver.seat)!;
    expect(rec.left).toBe(true); // 서버에는 있고
    stayers.forEach((a, i) => {
      const frames = framesOf(a.sock).slice(starts[i]!);
      noContinuityKeys(frames);
      expect(JSON.stringify(frames)).not.toContain('"left"');
    });
  });
});

describe("맵 선택 프레임 전수 (D-20·D-21, L40·L42·L44)", () => {
  const stateFrames = (sock: TestSocket): Array<Extract<ServerMessage, { t: "state" }>> =>
    framesOf(sock).filter((m): m is Extract<ServerMessage, { t: "state" }> => m.t === "state");

  it("대기실부터 시작 직전까지 모든 state 프레임에 map 키가 없고 mapChoice 만 있다. 시작 뒤에는 신분(시민·경찰·의사·마피아·유령)과 무관하게 모두 같은 map 이고, 새 view 경로는 mapChoice·map 둘뿐이다", { timeout: 90_000 }, async () => {
    const room = await seat(5, 0);
    const socks = [room.host, ...room.guests.map((g) => g.sock)];
    for (const sock of socks) await flush(sock);
    for (const sock of socks) {
      expect(lastViewOf(sock).mapChoice).toBe("bar");
      for (const m of stateFrames(sock)) expect("map" in m.view).toBe(false);
    }
    send(room.host, { t: "start" });
    for (const sock of socks) await nextFrame(sock, (m) => m.t === "state" && m.view.phase === "assigning");
    await advanceTo(room.code, socks, "dayAnnounce");
    for (const sock of socks) await flush(sock);
    const actors = actorsOf(room);
    const g: Game = { code: room.code, socks, actors };
    await advanceTo(room.code, socks, "discussion");
    for (const sock of socks) await flush(sock);
    const ghost = actors.find((a) => a.seat !== 0 && a.role === "citizen") ?? actors.find((a) => a.seat !== 0)!;
    await ghostsOf(g, [ghost.seat]);

    const mapOfRole = new Map<string, Set<string>>();
    for (const a of actors) {
      const v = lastViewOf(a.sock);
      const key = a.seat === ghost.seat ? "ghost" : a.role;
      mapOfRole.set(key, (mapOfRole.get(key) ?? new Set()).add(`${v.map}|${v.mapChoice}`));
    }
    expect([...mapOfRole.values()].map((set) => [...set].join(",")).every((x) => x === "bar|bar")).toBe(true);
    expect(mapOfRole.size).toBeGreaterThanOrEqual(3); // 신분이 실제로 섞여 있다(마피아·경찰·의사·시민 중 최소 셋 + 유령)

    // 모든 소켓의 모든 프레임: map 은 시작한 단계의 state 에만 있고, `.view.map*` 경로는 정확히 두 개다.
    const mapPaths = new Set<string>();
    for (const sock of socks) {
      for (const m of framesOf(sock)) {
        for (const path of keyPaths(m)) if (path.startsWith(".view.map")) mapPaths.add(path);
        if (m.t === "state") expect("map" in m.view).toBe(m.view.phase !== "lobby");
      }
    }
    expect([...mapPaths].sort()).toEqual([".view.map", ".view.mapChoice"]);
  });
});

describe("다시 하기 · 쉬는 사람 프레임 전수 (D-12~D-16, L38·L39·L44)", () => {
  const GAME1 = [RICH_TEXT.mafia1, RICH_TEXT.mafia2, RICH_TEXT.ghostA, RICH_TEXT.ghostP, RICH_TEXT.whisper, RICH_EXTRA.will];
  const GAME2 = ["GAME2-CHAT-CANARY", "GAME2-WILL-CANARY", "GAME2-WHISPER-CANARY"];
  // 23-10: gameId·startedAt 은 새 판이 시작될 때 서버가 새로 쓰는 키다(D1 판 기록, D-16) — 지난 판 값을 넘겨받는 것이 아니다.
  const ROOM_KEYS = "code,createdAt,everConnected,expiresAt,gameId,hostId,map,nextJoinSeq,phase,phaseEndsAt,players,round,startedAt";
  const roomKeysFor = (map: unknown): string => map === "bar" ? `barChairs,${ROOM_KEYS}` : ROOM_KEYS;
  const ROW_KEYS = "animal,connId,connected,id,joinSeq,nickname,nicknameKey,role,seat,token";
  const BENCH_ROW_KEYS = "animal,connId,connected,id,joinSeq,nickname,nicknameKey,seat,token";
  type StoredShape = { bench?: Array<Record<string, unknown>>; players: Array<Record<string, unknown>> } & Record<string, unknown>;
  const keysOf = (o: object): string => Object.keys(o).sort().join(",");

  /** 새 판 구간의 프레임에 지난 판의 비공개 흔적이 없다: canary 본문, 결과, 기록, 준비·앉음 표시. */
  function assertFresh(frames: ServerMessage[], canaries: readonly string[], round: number, tag: string): void {
    for (const msg of frames) {
      const json = JSON.stringify(msg);
      for (const c of canaries) expect(`${tag}:${msg.t}:${json.includes(c)}`).toBe(`${tag}:${msg.t}:false`);
      if (msg.t !== "state") continue;
      const v = msg.view;
      expect(`${tag}:round:${v.round}`).toBe(`${tag}:round:${round}`);
      expect(`${tag}:result:${"result" in v}`).toBe(`${tag}:result:false`);
      expect(`${tag}:ready/sat:${v.players.some((p) => "ready" in p || "sat" in p)}`).toBe(`${tag}:ready/sat:false`);
      expect(`${tag}:voteLog:${v.day !== undefined && "voteLog" in v.day}`).toBe(`${tag}:voteLog:false`);
      expect(`${tag}:morning:${v.day !== undefined && "morning" in v.day}`).toBe(`${tag}:morning:false`);
      expect(`${tag}:chalk:${v.day !== undefined && "chalk" in v.day}`).toBe(`${tag}:chalk:false`);
      expect(`${tag}:records:${(v.me.records ?? []).length}`).toBe(`${tag}:records:0`);
      expect(`${tag}:alive:${v.players.every((p) => p.alive !== false)}`).toBe(`${tag}:alive:true`);
    }
  }

  it(
    "L39·L44: 1판(밤 마피아·유령 채팅·귓속말·유언·찬반·주장·동작) → 다시 하기 → 2판 → 쉬었던 사람이 sat 로 합류했다 준비 → 3판. 새 판 어디에도 지난 판 canary·기록이 없다",
    { timeout: 300_000 },
    async () => {
      const g = await richEndedGame6({ extras: true });
      const code = g.code;
      await useLegacyResultDeadline(code);
      const host = g.socks[0]!;
      const sitterSock = g.socks[5]!;
      const sitterToken = g.actors[5]!.token;
      const sitterSeat = g.actors[5]!.seat;
      let players = g.socks.slice(0, 5);

      // L44: 새 공개 경로 players[].ready 의 값은 신분과 무관하다 — 모든 신분 소켓의 players[] 가 같다.
      await readyUp(players.slice(1), g.socks, 5);
      const rows = new Set(g.socks.map((s) => JSON.stringify(lastViewOf(s).players)));
      expect(rows.size).toBe(1);
      for (const s of g.socks) expect(lastViewOf(s).players.filter((p) => p.ready === true).length).toBe(5);

      // 1판 → 2판
      const since1 = g.socks.map((s) => mark(s));
      send(host, { t: "rematch", round: 1 });
      for (const s of players) await nextFrame(s, (m) => m.t === "state" && m.view.phase === "assigning" && m.view.round === 2);
      await nextFrame(sitterSock, (m) => m.t === "state" && m.view.resting === true);
      let stored = (await storedRoom(code)) as unknown as StoredShape;
      expect(keysOf(stored).replace("bench,", "")).toBe(roomKeysFor(stored.map));
      expect("bench" in stored).toBe(true);
      for (const row of stored.players) expect(keysOf(row).replace("look,", "")).toBe(ROW_KEYS); // look 은 사용자가 고른 공개 의상이다.
      expect(stored.bench!.map((r) => keysOf(r).replace("look,", ""))).toEqual([BENCH_ROW_KEYS]); // 쉬기 전에 고른 look 은 남는다.
      expect(await chatKeysOf(code)).toEqual([]);

      await advanceTo(code, players, "dayAnnounce");
      await advanceTo(code, players, "discussion");
      // 다시 붙은 소켓: 지난 판 줄이 하나도 없다
      const fresh = await connect(code);
      const lines = await helloForLog(fresh, g.actors[4]!.token);
      expect(lines).toEqual([]);
      players = [...players.slice(0, 4), fresh];
      // 2판의 비공개 기록: 채팅(all)·유언·귓속말
      await resetChatRates(code);
      const talkers = players.map((s) => ({ sock: s, seat: lastViewOf(s).me.seat }));
      send(talkers[1]!.sock, { t: "chat", text: GAME2[0]!, pk: phaseKeyOfView(talkers[1]!.sock) });
      send(talkers[2]!.sock, { t: "will", text: GAME2[1]! });
      send(talkers[3]!.sock, { t: "whisper", to: talkers[0]!.seat, text: GAME2[2]! });
      for (const s of players) await settle(s, mark(s));
      expect((await chatKeysOf(code)).length).toBeGreaterThan(0);

      const beforeEnd = g.socks.map((s) => mark(s));
      assertFresh(framesOf(host).slice(since1[0], beforeEnd[0]), GAME1, 2, "r2/host");
      for (const [i, s] of players.entries()) if (s !== fresh) assertFresh(framesOf(s).slice(since1[i], beforeEnd[i]), GAME1, 2, `r2/seat${i}`);
      assertFresh(framesOf(fresh), GAME1, 2, "r2/fresh");
      // 쉬는 사람은 전용 state 한 개뿐이고 그 안에도 지난 판 흔적이 없다
      expect(framesOf(sitterSock).slice(since1[5]).filter((m) => m.t !== "pong").map((m) => m.t)).toEqual(["state"]);
      for (const m of framesOf(sitterSock).slice(since1[5])) for (const c of [...GAME1, ...GAME2]) expect(JSON.stringify(m).includes(c)).toBe(false);

      // 2판 끝 → 쉬던 사람이 sat 로 합류
      await toEndedByMafia(code, players);
      await useLegacyResultDeadline(code);
      await nextFrame(sitterSock, (m) => m.t === "state" && m.view.phase === "ended");
      const satView = lastViewOf(sitterSock);
      expect(satView.me.role).toBeUndefined();
      expect(satView.players.filter((p) => p.sat === true).map((p) => p.seat)).toEqual([sitterSeat]);
      stored = (await storedRoom(code)) as unknown as StoredShape;
      expect("bench" in stored).toBe(false);
      const satRow = stored.players.find((p) => p.seat === sitterSeat)!;
      expect(satRow.sat).toBe(true);
      expect("role" in satRow).toBe(false);

      // 준비: 합류한 사람이 round 2 로 준비하면 6명이 모두 참가자가 된다.
      const all = [...players, sitterSock];
      await readyUp([...players.slice(1), sitterSock], all, 6, 2);
      const since2 = all.map((s) => mark(s));
      send(players[0]!, { t: "rematch", round: 2 });
      for (const s of all) await nextFrame(s, (m) => m.t === "state" && m.view.phase === "assigning" && m.view.round === 3);
      stored = (await storedRoom(code)) as unknown as StoredShape;
      expect(keysOf(stored)).toBe(roomKeysFor(stored.map));
      for (const row of stored.players) expect(keysOf(row).replace("look,", "")).toBe(ROW_KEYS); // look 은 사용자가 고른 공개 의상이다.
      expect(stored.players.length).toBe(6);
      expect(await chatKeysOf(code)).toEqual([]);
      await advanceTo(code, all, "roleReveal");
      await advanceTo(code, all, "dayAnnounce");
      for (const [i, s] of all.entries()) assertFresh(framesOf(s).slice(since2[i]), [...GAME1, ...GAME2], 3, `r3/seat${i}`);
      // 합류했던 사람도 이제 자기 역할을 받는다
      expect(lastViewOf(sitterSock).me.role).toBeDefined();
      // 새 공개 경로는 정확히 이 목록 안이다 — 모든 소켓의 모든 프레임
      const playerPaths = new Set<string>();
      for (const s of g.socks) for (const m of framesOf(s)) for (const path of keyPaths(m)) if (path.startsWith(".view.players[].")) playerPaths.add(path.slice(".view.players[]".length));
      for (const path of playerPaths) expect([".seat", ".nickname", ".connected", ".isHost", ".alive", ".animal", ".look", ".badge", ".badgeSwapped", ".ready", ".sat"]).toContain(path);
    },
  );
});

/** 소켓 view 로 만든 지금의 단계 키(`판:일차:단계`). */
function phaseKeyOfView(sock: TestSocket): string {
  const v = lastViewOf(sock);
  return `${v.round ?? 1}:${v.day?.n ?? 0}:${v.phase}`;
}

// ---- 기본판 전수 검사 (13-04, FLOW-03, 결정 0072, D-05, T-13-11·T-13-13) ----

// 정치 장치 넷(배지·귓속말·결선·결전)이 모두 꺼진 기본판에서만 뜻이 있다(하나라도 켜면 그 장치의 경로가 정당하게 나온다 — 켜진 장치는 위의 켜짐 전용 describe 들이 본다).
// 순차 지목(day.turn)은 22페이즈부터 기본 규칙이라 꺼진 장치가 아니다 — politicsOn 이 순차 지목을 빼고 정의돼 이 구역이 skip 되지 않는다(22-09 Pitfall 2).
describe.skipIf(politicsOn(GAME_RULES))("기본판 — 꺼진 장치 키 0건 (FLOW-03, 결정 0072)", () => {
  /** 한 판 전체의 프레임에서 있으면 안 되는 view 키 경로(접두 포함). 허용 경로는 넓히지 않았다 — 이 경로들은 허용 목록에도 없다. */
  const OFF_KEY_PATHS = [
    ".view.players[].badge",
    ".view.players[].badgeSwapped",
    ".view.day.runoff",
    ".view.day.showdown",
    ".view.day.verdict.last",
    ".view.me.whisperUsed",
    ".view.me.ballot",
  ];
  const hitsOf = (msg: ServerMessage): string[] => {
    const out: string[] = [];
    for (const path of keyPaths(msg)) {
      if (OFF_KEY_PATHS.some((off) => path === off || path.startsWith(`${off}.`) || path.startsWith(`${off}[`))) out.push(`${path}`);
    }
    if (msg.t === "chat" && (msg.k === "whisper" || msg.k === "whispered")) out.push(`chat k=${msg.k}`);
    if (msg.t === "chatLog") for (const l of msg.lines) if (l.k === "whisper" || l.k === "whispered") out.push(`chatLog k=${l.k}`);
    if (msg.t === "state" && (msg.view.phase === "runoff" || msg.view.phase === "showdown")) out.push(`phase=${msg.view.phase}`);
    return out;
  };

  it("로비 → 낮 → 투표 → 변론 → 찬반 → 처형 → 밤 → 아침 → 결과까지 모든 소켓의 모든 프레임에 꺼진 장치의 키·줄·단계가 0건이고, 거절된 badge·whisper 는 보낸 소켓에만 오류 한 프레임이다", { timeout: 120_000 }, async () => {
    // richEndedGame6: 1일차 토론에서 경찰이 badge, 시민 X 가 badge 와 whisper 를 보내 보고(모두 거절) 그 뒤 한 판을 ended 까지 돈다.
    const g = await richEndedGame6();
    const rejects = new Map<number, number>();
    const first: string[] = [];
    for (const a of g.actors) {
      let errors = 0;
      for (const msg of framesOf(a.sock)) {
        if (msg.t === "error") {
          expect(msg.code).toBe("BAD_MESSAGE");
          errors += 1;
        }
        first.push(...hitsOf(msg).map((h) => `seat${a.seat}: ${h}`));
        // 결과 공개 묶음(11-03)의 귓속말·주장 부분은 빈 줄이다 — 꺼진 장치의 줄이 생기지 않는다.
        if (msg.t === "resultLog" && (msg.part === "whisper" || msg.part === "claim")) expect(`${a.seat}:${msg.part}:${msg.lines.length}`).toBe(`${a.seat}:${msg.part}:0`);
      }
      rejects.set(a.seat, errors);
    }
    // 처음 걸린 경로 한 줄
    expect(first[0] ?? "없음").toBe("없음");
    // 거절: 경찰은 badge 한 번, 시민 X 는 badge·whisper 각 한 번 — 보낸 소켓만 받았다.
    for (const a of g.actors) expect(`${a.seat}:${rejects.get(a.seat)}`).toBe(`${a.seat}:${a === g.police ? 1 : a === g.citizenX ? 2 : 0}`);
    // 귓속말 본문(canary)은 어떤 소켓의 어떤 프레임에도 없다.
    for (const a of g.actors) expect(framesOf(a.sock).some((m) => JSON.stringify(m).includes("귓속말 본문 CANARY"))).toBe(false);
    // 저장된 방에도 주장·귓속말 기록이 없다.
    const room = JSON.stringify(await storedRoom(g.code));
    expect(room.includes("badge") || room.includes("whispers")).toBe(false);
    // 한 판이 실제로 끝까지 갔다(아무것도 안 보는 검사가 되지 않게).
    for (const a of g.actors) expect(lastViewOf(a.sock).phase).toBe("ended");
  });
});

// ---- 찬반 집계 공개 (22-09, D-11·D-26) ----
// 찬반 중 모두에게 같은 값은 day.verdictCount{yes,no} 뿐이다. 던진 좌석(day.voted)·후보(day.candidate)는 싣지 않고, 개인 표(verdictVote)는 본인 me 에만 간다.
describe("찬반 집계 공개 — 수만 모두에게, 좌석·개인 표는 아니다 (D-11·D-26, T-22-15)", () => {
  it("찬반 단계 프레임: 모든 소켓의 day.verdictCount 가 같고, day.voted·day.candidate·서버 전용 키가 없으며 verdictVote 는 본인 me 에만 있다", { timeout: 60_000 }, async () => {
    const g = await startedGame("verdict", 3);
    const [a0, a1, a2] = g.actors;
    const from = g.socks.map(mark);
    send(a0!.sock, { t: "verdict", agree: true });
    for (const sock of g.socks) await settle(sock, mark(sock));
    send(a1!.sock, { t: "verdict", agree: false });
    for (const sock of g.socks) await settle(sock, mark(sock));
    send(a0!.sock, { t: "verdict", agree: false }); // 번복
    for (const sock of g.socks) await settle(sock, mark(sock));

    const counts = g.socks.map((s) => JSON.stringify(lastViewOf(s).day?.verdictCount));
    expect(new Set(counts).size).toBe(1);
    expect(counts[0]).toBe('{"yes":0,"no":2}');
    for (let i = 0; i < g.socks.length; i += 1) {
      const actor = g.actors[i]!;
      for (const msg of framesOf(g.socks[i]!).slice(from[i]!)) {
        if (msg.t !== "state" || msg.view.phase !== "verdict") continue;
        const paths = keyPaths(msg);
        expect(paths.filter((p) => p === ".view.day.voted" || p === ".view.day.candidate").join(",")).toBe("");
        expect(paths.filter((p) => p.endsWith(".verdictVote") && p !== ".view.me.verdictVote").join(",")).toBe("");
        // 개인 표는 본인 소켓의 me 로만: 던지지 않은 사람의 me 에는 키가 없다
        if (actor.seat === a2!.seat) expect(Object.hasOwn(msg.view.me, "verdictVote")).toBe(false);
      }
    }
    expect(lastViewOf(a0!.sock).me.verdictVote).toBe(false);
    expect(lastViewOf(a1!.sock).me.verdictVote).toBe(false);
    expect(Object.hasOwn(lastViewOf(a2!.sock).me, "verdictVote")).toBe(false);
  });
});

describe("키워드 공개 경로 고정 (23-06, D-06·D-14, T-23-20)", () => {
  it("키워드가 view 에 싣는 경로는 허용 목록과 정확히 같고, 서버 전용 이름은 그 경로의 어디에도 없다", () => {
    const sample = {
      view: {
        me: { keyword: "단어", answer: { text: "글", final: false, keywordBlocked: true } },
        day: { keyword: { genre: "영화", answer: "단어", answers: [{ order: 1, seat: 0, text: "글" }], presentation: { order: 1, total: 4, seat: 0, text: "글" } } },
      },
    };
    // 컨테이너 경로(.view·.view.me·.view.day)는 다른 키도 담으므로 키워드 줄기(keyword·answer)만 본다.
    const keywordOnly = keyPaths(sample).filter((pth) => /^\.view\.(me\.(keyword|answer)|day\.keyword)/.test(pth));
    expect(keywordOnly.sort()).toEqual([...KEYWORD_WIRE_PATHS].sort());
    for (const path of KEYWORD_WIRE_PATHS) expect(SERVER_ONLY_KEYS.includes(path.slice(path.lastIndexOf(".") + 1)), path).toBe(false);
    for (const name of ["keywordProbed", "answerSubmits", "answerDraft"]) expect(SERVER_ONLY_KEYS.includes(name), name).toBe(true);
    // 서버 전용 이름이 와이어에 나오면 이 검사가 잡는다
    expect(keyPaths({ view: { me: { answerDraft: "x" } } }).filter((pth) => SERVER_ONLY_KEYS.includes(pth.slice(pth.lastIndexOf(".") + 1)))).toEqual([".view.me.answerDraft"]);
  });
});
