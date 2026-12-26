import { DurableObject } from "cloudflare:workers";
import { CLOSE_CODES, MAX_FRAME_BYTES } from "../shared/protocol";
import type { AnimalId, ApiErrorCode, BadgeId, BotVoteExec, BotVotePick, ChatChannel, ChatRejectWhy, ClientMessage, EmoteId, OutfitId, RemovedReason, ReportReason, RoomPreview, ServerMessage, WorldFrame, WsErrorCode } from "../shared/protocol";
import { ANIMAL_PICK_MIN_GAP_MS, normalizeAnimalRoster, setAnimal } from "../shared/game/animalRoster";
import { BOT_CHAT_LINES, BOT_DEFENSE_MORE, botMafiaTarget, botWakeAt, isBot, syncBotPlan, takeDueBotSteps } from "../shared/game/bots";
import type { BotStep } from "../shared/game/bots";
import { freshBotLine, soloBotDiscussion, useSoloBotStrategy } from "../shared/game/botStrategy";
import { isAlive } from "../shared/game/alive";
import { audience, channelOf, phaseKey, worldVisibleTo } from "../shared/game/audience";
import { applyAbsence, leaveGame } from "../shared/game/absence";
import { voteExpel } from "../shared/game/expel";
import { emptyGameCloseAt, inGame, pruneBench, pruneLobby, resolveHost } from "../shared/game/continuity";
import { CHAT_KEY_PREFIX, appendLine, appendWhisperPair, chatKey, clearSeat, emptyChatLog, replayFor, restoreChatLog, seatMask, toWire } from "../shared/game/chatLog";
import type { ChatLog } from "../shared/game/chatLog";
import { checkChatSend, sanitizeChatText, typingRelay } from "../shared/game/chatRules";
import { emoteGate } from "../shared/game/emote";
import type { EmoteSenderState } from "../shared/game/emote";
import type { ChatSenderRate, TypingRelayState } from "../shared/game/chatRules";
import {
  attachConnection,
  createRoomState,
  detachConnection,
  findPlayerByToken,
  isLegacyV3Room,
  joinRoom,
  kickPlayer,
  leaveRoom,
  normalizeStoredRoom,
  roundOf,
  startGame,
} from "../shared/game/room";
import type { JoinError } from "../shared/game/room";
import type { Player, RoomState } from "../shared/game/room";
import { placeGuess } from "../shared/game/guess";
import { completeNight, pickRecipientIds, pickTarget } from "../shared/game/night";
import { BADGE_MIN_GAP_MS, setBadge } from "../shared/game/badge";
import { LOOK_MIN_GAP_MS, setLook } from "../shared/game/look";
import { attachBenchConnection, detachBenchConnection, findAnyByToken, allAgain, backToLobby, isResting, leaveBench, rematch, setReady } from "../shared/game/rematch";
import { buildGameRow, buildPlayRow, playLeftCount } from "../shared/game/gameLog";
import type { GameRow } from "../shared/game/gameLog";
import { countFault, finishPlay, insertGame, insertPlay } from "./gameLog";
import { REPORT_LINES, insertReport, reportLines } from "./reports";
import { sendWhisper } from "../shared/game/whisper";
import { SUSPECT_MIN_GAP_MS, stickNote } from "../shared/game/postit";
import { ANSWER_MIN_GAP_MS } from "../shared/game/answerRules";
import { shrinkDeadline } from "../shared/game/early";
import { submitAnswer } from "../shared/game/keywordAnswer";
import { KEYWORD_SWITCH, pickKeyword } from "../shared/game/keywords";
import type { KeywordPicker } from "../shared/game/room";
import { WILL_MIN_GAP_MS, noteRecipientIds, saveNote, saveWill } from "../shared/game/will";
import { resetToLobby, setBotCount, setBotVote, setTestRole, skipPhase } from "../shared/game/testTools";
import type { RoleId } from "../shared/game/roles";
import { RULES } from "../shared/game/ruleset";
import { nextWakeAt, tick } from "../shared/game/tick";
import { phaseIntroActive } from "../shared/game/phases";
import { allRolesReady, confirmRole } from "../shared/game/roleReadiness";
import { testFeaturesEnabled } from "../shared/testMode";
import { castPoint } from "../shared/game/nomination";
import { castRunoffVote } from "../shared/game/runoff";
import { acceptLastWord, castShowdownPoint } from "../shared/game/showdown";
import { castVerdict } from "../shared/game/verdict";
import { phaseSkipOpensAt, votePhaseSkip } from "../shared/game/phaseSkip";
import { MAP_PHASES, canMove } from "../shared/game/movement";
import { layoutFor, layoutKey } from "../shared/game/gather";
import { BAR_MAP, BAR_SEATS_FX, STAGE_SPOT, barChairAssignment } from "../shared/game/map";
import type { MapDef } from "../shared/game/map";
import { ROOM_MAP_ID } from "../shared/game/maps";
import { WORLD_FLUSH_MS, captureHome, compactWorld, despawnPlayer, emptyWorld, forceSegment, moveFrame, nextWanderAt, planMoveSegment, planWander, positionAtFx, requestMove, respawnAll, restSegment, restoreWorld, segmentEndsAt, snapFrame, spawnPlayer } from "../shared/game/world";
import type { Segment, WorldState } from "../shared/game/world";
import { buildPreview, buildView } from "../shared/game/view";
import { ClientMessageSchema } from "../shared/schemas";
import { cryptoRandInt, randomToken } from "./random";

export type CreateRoomRpcResult =
  | { ok: true; token: string; seat: number }
  | { ok: false; error: "CODE_TAKEN" | "NICKNAME_INVALID" };

export type JoinRpcResult =
  | { ok: true; token: string; seat: number }
  | { ok: false; error: "ROOM_NOT_FOUND" | JoinError };

const playerKeyOf = (playerId: string): string => `player:${playerId}`;

/** 소켓에 붙는 첨부. hello 전 소켓은 첨부가 없다. */
interface SocketAttachment {
  playerId: string;
  connId: string;
  /** 마지막 게임 중 신호 시각(결정 0130). 신호를 보낸 적 없는 소켓에는 없다. */
  seen?: number;
}

/** 첫날 키워드 고르는 함수(WR-03): 키워드 목록은 서버만 import 한다. 스위치(D-29, 시험에서 끔)는 호출 시점에 읽어 꺼져 있으면 키워드 단계가 없다. */
function keywordPickerNow(): KeywordPicker | undefined {
  return KEYWORD_SWITCH.on ? pickKeyword : undefined;
}

function jsonError(error: ApiErrorCode, status: number): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

// 연결당 속도 제한: 1000ms 창에 20개를 넘으면 처리하지 않고 창마다 한 번만 알린다.
const RATE_WINDOW_MS = 1000;
const RATE_MAX_MESSAGES = 20;
/** 여덟 자리와 쉬는 사람, 다시 접속하는 동안 겹치는 연결까지 넉넉히 본 수(결정 0135). */
const MAX_SOCKETS = 24;

const PHASE_INPUT = new Set<ClientMessage["t"]>([
  "roleReady", "nightDone", "guess", "pick", "endDiscussion", "phaseSkip", "point",
  "verdict", "move", "typing", "emote", "badge", "whisper", "will", "note", "answer",
]);
// DO storage.delete(keys[]) 의 한 번 최대 키 수.
/** 게임 중 신호(ping hb, 5초마다)가 이만큼 없으면 끊긴 것으로 본다(결정 0130, 15~20초 안에 표시). */
const STALE_MS = 18_000;
const CHAT_DELETE_MAX = 128;
// 착석을 먼저 보여 주고 역할 화면으로 전환할 여유.
const OPENING_SEAT_MARGIN_MS = 180;
// 바의 가장 긴 착석 경로를 3초 안에 걷고 저장된 이동 구간으로도 복원 가능한 속도다.
const OPENING_SEAT_MAX_V = 900;

function openingSeatSegment(cur: Segment, dest: { x: number; z: number }, now: number, map: MapDef, deadline: number): Segment {
  const available = deadline - now - OPENING_SEAT_MARGIN_MS;
  if (available <= 0) return restSegment(dest.x, dest.z, now);
  const seg = planMoveSegment(cur, dest, now, map);
  if (seg.p.at(-2) !== dest.x || seg.p.at(-1) !== dest.z) return restSegment(dest.x, dest.z, now);
  const duration = segmentEndsAt(seg) - now;
  if (duration <= available) return seg;
  const speed = Math.ceil(seg.v * duration / available);
  // 오래된 접속이 배정 끝 무렵에 돌아오면 과속 대신 자기 자리에서 시작한다.
  return speed <= OPENING_SEAT_MAX_V ? { ...seg, v: speed } : restSegment(dest.x, dest.z, now);
}

interface RateWindow {
  windowStart: number;
  count: number;
  warned: boolean;
}

// 방 하나 = Durable Object 하나(이름 = 6자리 코드). 상태는 단일 키 "room" 에 영속하고,
// 소켓은 하이버네이션 API(acceptWebSocket)로 받는다.
export class Room extends DurableObject<Env> {
  private room: RoomState | null = null;
  // 로비 이동 상태(06-08). room 키와 분리된 storage "world" 키에 저장한다 — 위치가 room 키를 매번 다시 쓰지 않게(RESEARCH R6).
  private world: WorldState = emptyWorld();
  private restoredBarLayout = false;
  // 위치 저장 디바운스 타이머(인메모리). 하이버네이션·퇴거로 사라져도 잃는 것은 마지막 2초의 탭뿐이다(RESEARCH A6).
  private worldFlushTimer: ReturnType<typeof setTimeout> | null = null;
  // 인메모리라 하이버네이션으로 비면 새로 센다(수용). 소켓 객체가 키라 hello 전 소켓도 센다.
  private readonly rates = new WeakMap<WebSocket, RateWindow>();
  // 입력 중 중계 기록(사람 id -> 마지막 켜짐 중계). 인메모리라 하이버네이션으로 비면 새로 센다 — 결과는 신호가 한 번 더 중계될 뿐이다(수용, A2).
  // 서버는 입력 중 타이머를 두지 않는다(A1): 만료는 받는 쪽 4.5초와 보내는 쪽 4초 무입력이 맡는다.
  private readonly typingRelays = new Map<string, TypingRelayState>();
  // 채팅 줄 보관(결정 0058): 메모리 사본이다. 채널별 seq·수신자 마스크를 appendLine 이 정하고, 줄 하나가 storage 키 하나(chat:000001…)로 저장된다.
  // room 키와 분리해 둔다(입장·시작마다 room 이 통째로 다시 쓰이기 때문, world 키와 같은 이유). 생성자가 chat: 키를 모두 읽어 같은 줄·같은 다음 seq 로 되살린다.
  private chatLog: ChatLog = emptyChatLog();
  // 사람(봇 포함)별 최근 전송 기록(D5 도배 제한). 인메모리라 하이버네이션으로 비면 새로 센다(수용) — 제한이 한 번 느슨해질 뿐이다.
  private readonly chatRates = new Map<string, ChatSenderRate>();
  // 동작 채널별 번호(결정 0068, 10-01). 인메모리 — 동작은 사건이라 저장하지 않는다(L28).
  private emoteSeq: Record<ChatChannel, number> = { all: 0, mafia: 0, ghost: 0 };
  // 사람별 동작 연타 기록(emoteGate: 앞 동작 길이·1000ms·10초 5번, O-1). 인메모리라 하이버네이션으로 비면 제한이 한 번 느슨해질 뿐이다(수용). 받아들여진 이동 요청은 그 사람의 기록을 지운다.
  private readonly emoteRates = new Map<string, EmoteSenderState>();
  // 유언·쪽지 저장 간격 기록(키 `will:{id}`·`note:{id}` -> 마지막으로 받아들인 저장 ms, 결정 0061-10, 가정 A1, T-09-27). 인메모리라 하이버네이션으로 비면 새로 센다 — 한 번 더 받아들일 뿐이다(수용).
  // 받아들여 상태가 바뀐 저장만 기록하고, 거절·같은 값은 기록하지 않는다. 간격 안의 요청은 오류 프레임 없이 버린다.
  private readonly writeAt = new Map<string, number>();
  // 새 유령 snap 을 이미 보낸 사람 id(08-09, 가정 A1). 인메모리라 하이버네이션·퇴거로 비면 유령에게 snap 이 한 번 더 갈 뿐이다(유령에게만, 무해).
  private readonly ghostSnapped = new Set<string>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // 대기 중인 알람은 옛 저장 방 정규화로 단계·마감·봇 계획이 바뀐 경우에만 새로 건다.
    ctx.blockConcurrencyWhile(async () => {
      // room·world 를 한 번에 읽는다(06-08). 위치는 room 키와 분리된 별도 키다.
      const got = await ctx.storage.get(["room", "world"]);
      const stored = (got.get("room") as RoomState | undefined) ?? null;
      if (stored) {
        // 1페이즈 종착 단계로 저장된 방은 낮 시작 발표로 옮긴다(RESEARCH Pattern 6). 바뀌지 않으면 같은 객체다.
        const restored = normalizeAnimalRoster(normalizeStoredRoom(stored, Date.now()));
        const migratedChairs = restored.phase !== "lobby" && restored.map === "plaza"
          ? barChairAssignment(restored.players.filter((p) => p.sat !== true).map((p) => p.seat))
          : undefined;
        const normalized: RoomState = restored.phase !== "lobby" && restored.map !== ROOM_MAP_ID
          ? { ...restored, map: ROOM_MAP_ID, ...(migratedChairs !== undefined ? { barChairs: migratedChairs } : {}) }
          : restored;
        // 옛 표시가 있어 대기실로 되돌려진 방인가(22 WR-04). 방 상태만 되돌리면 옛 판의 채팅 저장분과 월드의 lay·home 이 남는다.
        const wasLegacy = isLegacyV3Room(stored);
        // 깨어날 때마다 살아 있는 소켓 기준으로 connected 를 다시 계산한다(배포·크래시로 소켓이 사라진 경우 보정).
        const live = new Set<string>();
        for (const ws of ctx.getWebSockets()) {
          const att = ws.deserializeAttachment() as SocketAttachment | null;
          if (att) live.add(att.connId);
        }
        this.room = {
          ...normalized,
          // 서버 봇은 소켓이 없는 채로 항상 연결된 상태다(결정 0024) — 안 그러면 깨어날 때마다 끊김이 되어 시작 규칙이 깨진다.
          // 소켓이 사라져 끊긴 사람(과 끊긴 시각이 아직 없는 옛 저장 방 사람)은 지금을 끊긴 시각으로 기록한다 — 방장 이양·로비 정리가 센다(D-17·D-18).
          players: normalized.players.map((p) => {
            if (isBot(p) || (p.connId !== null && live.has(p.connId))) return p;
            return { ...p, connected: false, connId: null, disconnectedAt: p.disconnectedAt ?? Date.now() };
          }),
          // 쉬는 사람(11-08)도 같은 보정을 받는다 — 소켓이 사라졌으면 끊김으로 표시하고 정리 시계를 시작한다.
          ...(normalized.bench === undefined
            ? {}
            : {
                bench: normalized.bench.map((p) =>
                  p.connId !== null && live.has(p.connId) ? p : { ...p, connected: false, connId: null, disconnectedAt: p.disconnectedAt ?? Date.now() },
                ),
              }),
        };
        // 저장된 위치를 되살린다. world 키가 없거나 손상된 사람은 입장 지점에 선다(MAP-05).
        const map = this.mapDef();
        const restoredAt = Date.now();
        this.world = restoreWorld(migratedChairs === undefined ? got.get("world") : undefined, this.room.players, restoredAt, map);
        this.restoredBarLayout = migratedChairs === undefined;
        if (migratedChairs !== undefined) {
          // 광장의 좌표와 자리 기억을 폐기하고 진행 중이던 판은 각자의 의자에서 이어 간다.
          for (const player of this.room.players) {
            const chair = migratedChairs[player.seat];
            if (chair === undefined) continue;
            const [x, z] = BAR_SEATS_FX[chair]!;
            this.world = forceSegment(this.world, player.id, restSegment(x, z, restoredAt));
          }
          if (this.room.day !== undefined) this.world = captureHome(this.world, Object.keys(this.world.segs), this.room.day);
        }
        if (wasLegacy) {
          // 다시 하기·대기실로 되돌리기(handleRematch·handleTestReset)와 같은 길: 채팅 저장 키를 모두 지우고(아래 복원이 빈 줄을 읽는다),
          // 월드는 모두를 입장 지점에 다시 세운다 — 옛 자리 기억(lay·home)을 버려 새 판 1일차가 옛 키를 재사용하지 않게 한다.
          const resetAt = Date.now();
          await this.deleteChatKeys([...(await ctx.storage.list({ prefix: CHAT_KEY_PREFIX })).keys()]);
          this.world = respawnAll(this.world, this.room.players, resetAt, this.mapDef());
          await ctx.storage.put("world", compactWorld(this.world, resetAt));
        }
        if (normalized !== stored) {
          if (migratedChairs === undefined) await ctx.storage.put("room", this.room);
          else await ctx.storage.put({ room: this.room, world: compactWorld(this.world, restoredAt) });
          if (normalized.phase !== stored.phase || normalized.phaseEndsAt !== stored.phaseEndsAt || normalized.botPlan !== stored.botPlan) {
            await this.reschedule();
          }
        }
        // 보관 줄을 되살린다(MAP-05 와 같은 복원 규칙, 결정 0058-1). 손상 레코드는 restoreChatLog 가 버린다. 방이 없으면 줄도 없다.
        const lines = await ctx.storage.list({ prefix: CHAT_KEY_PREFIX });
        this.chatLog = restoreChatLog(lines.values());
        if (migratedChairs !== undefined || normalized.phase !== stored.phase ||
            (Object.hasOwn(stored, "playtest") && !Object.hasOwn(normalized, "playtest"))) {
          if (normalized.phase !== stored.phase && this.syncLayout(restoredAt, false)) await this.flushWorld();
          this.broadcast(true);
          this.snapEachViewer(restoredAt);
        }
      }
    });
  }

  /** Worker 가 부르는 RPC. 살아 있는 방이 있으면 덮어쓰지 않고 CODE_TAKEN 을 돌려준다. 만료된 방은 정리하고 새로 만든다. */
  async createRoom(input: { code: string; nickname: string; now: number; testMode?: boolean; player?: string }): Promise<CreateRoomRpcResult> {
    // 만료됐지만 알람이 아직 못 지운 방이면 먼저 정리한다(옛 소켓을 닫고 저장소를 비운다). 안 그러면 옛 소켓이 새 방에서 죽은 연결로 남는다.
    await this.advance(input.now);
    if (this.room) return { ok: false, error: "CODE_TAKEN" };

    const hostId = crypto.randomUUID();
    const token = randomToken();
    const created = createRoomState({
      code: input.code,
      hostId,
      hostToken: token,
      hostNickname: input.nickname,
      now: input.now,
      testMode: testFeaturesEnabled(input),
    }, cryptoRandInt);
    if (!created.ok) return { ok: false, error: created.error };

    this.room = created.state;
    // 방장은 seat 0 의 입장 지점에 선다(MAP-01). 연결된 소켓이 아직 없어 보낼 프레임은 없다.
    this.world = spawnPlayer(emptyWorld(), hostId, 0, input.now, this.mapDef());
    this.markWorldDirty();
    await this.ctx.storage.put("room", this.room);
    await this.rememberPlayer(hostId, input.player);
    await this.reschedule();
    return { ok: true, token, seat: 0 };
  }

  /** 비인증 미리보기. 없는·만료된 방은 null. */
  async preview(now: number): Promise<RoomPreview | null> {
    await this.advance(now);
    if (!this.room) return null;
    return buildPreview(this.room);
  }

  /** 링크·코드 참가. 성공하면 이미 연결된 소켓들이 새 자리를 곧바로 본다. 토큰은 응답으로만 나간다. */
  async join(input: { nickname: string; now: number; player?: string }): Promise<JoinRpcResult> {
    await this.advance(input.now);
    if (!this.room) return { ok: false, error: "ROOM_NOT_FOUND" };
    const result = joinRoom(this.room, {
      playerId: crypto.randomUUID(),
      token: randomToken(),
      nickname: input.nickname,
    }, cryptoRandInt);
    if (!result.ok) return { ok: false, error: result.error };
    this.room = result.state;
    await this.persistAndBroadcast();
    // 새 사람은 자기 seat 의 입장 지점에 서고, 이미 연결된 소켓은 state 다음에 그 한 점 구간을 받는다(MAP-01).
    this.world = spawnPlayer(this.world, result.player.id, result.player.seat, Date.now(), this.mapDef());
    const seg = this.world.segs[result.player.id];
    if (seg) this.emitWorld(moveFrame(result.player.seat, seg));
    this.markWorldDirty();
    await this.rememberPlayer(result.player.id, input.player);
    return { ok: true, token: result.player.token, seat: result.player.seat };
  }

  async fetch(request: Request): Promise<Response> {
    await this.advance(Date.now());
    if (!this.room) return jsonError("ROOM_NOT_FOUND", 404);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    if (!this.makeRoomForSocket()) return jsonError("TOO_MANY", 429);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    // 하이버네이션 API: ws.accept() 를 직접 쓰지 않는다.
    this.ctx.acceptWebSocket(server!);
    return new Response(null, { status: 101, webSocket: client! });
  }

  /** 방 하나가 여는 연결 수의 상한. 넘으면 인사(hello)하지 않은 연결 하나를 닫아 자리를 내고, 그것도 없으면 받지 않는다. */
  private makeRoomForSocket(): boolean {
    const open = this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
    if (open.length < MAX_SOCKETS) return true;
    const silent = open.find((ws) => ws.deserializeAttachment() === null);
    if (silent === undefined) return false;
    silent.close(1013, "busy");
    return true;
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (this.overRateLimit(ws)) return;
    if (typeof message !== "string" || new TextEncoder().encode(message).byteLength > MAX_FRAME_BYTES) {
      ws.close(1009, "too_large");
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(message);
    } catch {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const result = ClientMessageSchema.safeParse(parsed);
    if (!result.success) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const msg: ClientMessage = result.data;

    // 모든 진입점은 먼저 만료 확인과 tick 을 거친다(늦은 알람·재시도에도 멱등).
    await this.advance(Date.now());

    // 쉬는 사람 소켓(11-08, 결정 D-13, T-11-25·T-11-30): ping 과 leave 만 처리하고 나머지는 응답 없이 버린다 — 오류 프레임도, state 도 없다.
    // 신원은 소켓 첨부의 playerId 이고, 판정은 hello 와 같은 서버 상태(bench)다. 게임 처리기는 이 문 뒤에 있어 쉬는 사람의 메시지가 닿지 않는다.
    const sender = this.room ? (ws.deserializeAttachment() as SocketAttachment | null) : null;
    if (this.room && sender !== null && isResting(this.room, sender.playerId)) {
      if (msg.t === "ping") this.sendTo(ws, { t: "pong", c: msg.c, serverNow: Date.now() });
      else if (msg.t === "leave") await this.handleBenchLeave(sender.playerId);
      return;
    }

    if (this.room && phaseIntroActive(this.room.phaseStartsAt, Date.now()) && PHASE_INPUT.has(msg.t)) {
      if (msg.t !== "move" && msg.t !== "typing" && msg.t !== "emote" && sender !== null) {
        this.sendRejection(ws, sender.playerId, "WRONG_PHASE");
      }
      return;
    }

    switch (msg.t) {
      case "hello":
        await this.handleHello(ws, msg.token);
        return;
      case "ping":
        this.sendTo(ws, { t: "pong", c: msg.c, serverNow: Date.now() });
        if (msg.hb === true) await this.noteHeartbeat(ws, Date.now());
        return;
      case "leave":
        await this.handleLeave(ws);
        return;
      case "kick":
        await this.handleKick(ws, msg.seat);
        return;
      case "expel":
        await this.handleExpel(ws, msg.seat, msg.on);
        return;
      case "report":
        await this.handleReport(ws, msg.seat, msg.reason);
        return;
      case "start":
        await this.handleStart(ws);
        return;
      case "roleReady":
        await this.handleRoleReady(ws);
        return;
      case "nightDone":
        await this.handleNightDone(ws);
        return;
      case "pick":
        await this.handlePick(ws, msg.target);
        return;
      case "endDiscussion":
        await this.handlePhaseSkip(ws, this.room?.phase === "discussion" ? phaseSkipOpensAt(this.room) : undefined, msg.on);
        return;
      case "phaseSkip":
        await this.handlePhaseSkip(ws, msg.opensAt, msg.on);
        return;
      case "point":
        await this.handlePoint(ws, msg.target);
        return;
      case "guess":
        await this.handleGuess(ws, msg.target);
        return;
      case "suspect":
        await this.handleSuspect(ws, msg.target, msg.remove);
        return;
      case "verdict":
        await this.handleVerdict(ws, msg.agree);
        return;
      case "testSkip":
        await this.handleTestSkip(ws);
        return;
      case "testReset":
        await this.handleTestReset(ws);
        return;
      case "testRole":
        await this.handleTestRole(ws, msg.role);
        return;
      case "testBots":
        await this.handleTestBots(ws, msg.count);
        return;
      case "testBotVote":
        await this.handleTestBotVote(ws, msg.exec, msg.pick);
        return;
      case "move":
        this.handleMove(ws, msg.x, msg.z);
        return;
      case "typing":
        this.handleTyping(ws, msg.on, msg.pk);
        return;
      case "emote":
        this.handleEmote(ws, msg.id, msg.pk);
        return;
      case "chat":
        await this.handleChat(ws, msg.text, msg.pk);
        return;
      case "badge":
        // 기본판(결정 0072)에서 꺼진 장치 — 지원하지 않는 기능과 같게 보인다: 오류 한 프레임만(state·저장·방송 없음).
        if (!RULES.badge) {
          this.rejectDisabled(ws);
          return;
        }
        await this.handleBadge(ws, msg.role);
        return;
      case "dress":
        await this.handleDress(ws, msg.look);
        return;
      case "animalPick":
        await this.handleAnimalPick(ws, msg.animal);
        return;
      case "mapPick":
        this.replyToLegacyMapPick(ws);
        return;
      case "ready":
        await this.handleReady(ws, msg.on, msg.round);
        return;
      case "rematch":
        await this.handleRematch(ws, msg.round);
        return;
      case "toLobby":
        await this.handleToLobby(ws, msg.round);
        return;
      case "whisper":
        if (!RULES.whisper) {
          this.rejectDisabled(ws);
          return;
        }
        await this.handleWhisper(ws, msg.to, msg.text);
        return;
      case "will":
        await this.handleWill(ws, msg.text);
        return;
      case "note":
        await this.handleNote(ws, msg.text);
        return;
      case "answer":
        await this.handleAnswer(ws, msg.text, msg.final);
        return;
      default: {
        // 새 메시지를 ClientMessage 에 더하고 여기를 빠뜨리면 컴파일이 실패한다 — 조용히 무시되지 않게(Pitfall 15).
        const unhandled: never = msg;
        void unhandled;
        return;
      }
    }
  }

  /** 창 안의 처리 한도를 넘었으면 true. 넘친 메시지는 처리하지 않고, 그 창에서 처음 한 번만 알린다. */
  private overRateLimit(ws: WebSocket): boolean {
    const now = Date.now();
    let w = this.rates.get(ws);
    if (!w || now - w.windowStart >= RATE_WINDOW_MS) {
      w = { windowStart: now, count: 0, warned: false };
      this.rates.set(ws, w);
    }
    w.count += 1;
    if (w.count <= RATE_MAX_MESSAGES) return false;
    if (!w.warned) {
      w.warned = true;
      this.sendTo(ws, { t: "error", code: "RATE_LIMITED" });
    }
    return true;
  }

  private attachmentOf(ws: WebSocket): SocketAttachment | null {
    return this.room ? (ws.deserializeAttachment() as SocketAttachment | null) : null;
  }

  private closePlayerSockets(playerId: string, reason: RemovedReason): void {
    for (const other of this.ctx.getWebSockets()) {
      const att = other.deserializeAttachment() as SocketAttachment | null;
      if (!att || att.playerId !== playerId) continue;
      try {
        other.close(CLOSE_CODES.REMOVED, reason);
      } catch {
        // 이미 닫힌 소켓은 무시한다.
      }
    }
  }

  // 대기실 나가기: 신원은 hello 때 서버가 붙인 소켓 첨부뿐이다.
  private async handleLeave(ws: WebSocket): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const before = this.room.players;
    if (inGame(this.room)) {
      await this.leaveMidGame(att.playerId);
      return;
    }
    const result = leaveRoom(this.room, att.playerId);
    if (!result.ok) {
      this.sendTo(ws, { t: "error", code: result.error === "WRONG_PHASE" ? "WRONG_PHASE" : "BAD_MESSAGE" });
      return;
    }
    this.closePlayerSockets(att.playerId, "left");
    if (this.room.phase === "ended") {
      // 결과 단계(D-14): 지우지 않고 left 로 표시만 한다 — 월드·명단은 그대로, 방장이면 이양된 새 hostId 가 실린다.
      this.room = result.state;
      // 기다리던 마지막 한 사람이 나가면 남은 사람은 모두 누른 상태다 — 바로 시작한다(결정 0132)
      if (this.room !== null && allAgain(this.room) && (await this.startAgain(this.room.hostId, roundOf(this.room)))) return;
      await this.persistAndBroadcast();
      await this.reschedule();
      return;
    }
    if (result.state === null) {
      await this.eraseRoom();
      return;
    }
    this.room = result.state;
    await this.vacateSeats(before, result.state.players);
    this.world = despawnPlayer(this.world, att.playerId);
    await this.persistAndBroadcast();
    await this.reschedule();
    await this.flushWorld();
  }

  // 쉬는 사람 나가기(11-08): 대기실이라면 동물 예약의 해제만 공개한다.
  // 게임 중 나가기(결정 0130): 탈락시키고 승패를 다시 본다. 사람이 아무도 남지 않으면 방을 지운다.
  private async leaveMidGame(playerId: string, reason: "left" | "kicked" = "left"): Promise<void> {
    const prev = this.room;
    if (!prev) return;
    const now = Date.now();
    const result = leaveGame(prev, playerId, now, cryptoRandInt);
    if (!result.ok) return;
    this.closePlayerSockets(playerId, reason);
    if (result.state === null) {
      await this.eraseRoom();
      return;
    }
    this.room = tick(result.state, now, cryptoRandInt);
    await this.afterTransition(prev, now);
  }

  private async eraseRoom(): Promise<void> {
    const closing = this.room;
    // 저장소를 비우면 판 수를 셀 값도 사라지므로 먼저 읽어 둔다.
    const players = closing && inGame(closing) ? await this.playersOf(closing) : [];
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.room = null;
    this.dropWorld();
    this.dropChat();
    this.ghostSnapped.clear();
    if (closing && inGame(closing)) await this.recordFinish(closing, "abandoned", players);
  }

  // 게임 중 주기 신호(결정 0130). 소켓이 닫히지 않은 채 조용해진 폰을 STALE_MS 안에 '자리 비움'으로 보이게 한다.
  // 신호를 한 번이라도 보낸 소켓만 본다. 마지막 시각은 소켓 첨부에 두어 DO 가 내려갔다 깨어나도 남는다.
  private async noteHeartbeat(ws: WebSocket, now: number): Promise<void> {
    const att = this.attachmentOf(ws);
    const room = this.room;
    if (!att || !room || !inGame(room)) return;
    ws.serializeAttachment({ ...att, seen: now } satisfies SocketAttachment);
    const player = room.players.find((p) => p.id === att.playerId);
    if (player !== undefined && !player.connected && player.left !== true) {
      // 조용해졌던 소켓이 다시 말한다 — 새 접속 없이 그 자리에서 되돌린다.
      this.room = resolveHost(attachConnection(room, player.id, att.connId), now);
      await this.persistAndBroadcast();
      await this.reschedule();
      return;
    }
    if (att.seen === undefined) await this.reschedule();
  }

  /** 신호가 끊긴 소켓의 사람을 끊김으로 바꾼 상태. 소켓은 닫지 않는다 — 신호가 돌아오면 noteHeartbeat 가 되돌린다. */
  private detachSilent(room: RoomState, now: number): RoomState {
    return this.heartbeats()
      .filter(({ at }) => now >= at + STALE_MS)
      .reduce((state, { att }) => detachConnection(state, att.playerId, att.connId, now), room);
  }

  private heartbeats(): { att: SocketAttachment; at: number }[] {
    const room = this.room;
    if (!room || !inGame(room)) return [];
    return this.ctx.getWebSockets().flatMap((ws) => {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att || att.seen === undefined || !room.players.some((p) => p.id === att.playerId && p.connId === att.connId)) return [];
      return [{ att, at: att.seen }];
    });
  }

  private async handleBenchLeave(playerId: string): Promise<void> {
    if (!this.room) return;
    const result = leaveBench(this.room, playerId);
    if (!result.ok) return;
    this.closePlayerSockets(playerId, "left");
    this.room = result.state;
    if (this.room.phase === "lobby") await this.persistAndBroadcast();
    else await this.ctx.storage.put("room", this.room);
    await this.reschedule();
  }

  private async handleKick(ws: WebSocket, seat: number): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const before = this.room.players;
    const result = kickPlayer(this.room, att.playerId, seat);
    if (!result.ok) {
      this.sendTo(ws, { t: "error", code: result.error });
      return;
    }
    this.closePlayerSockets(result.removedId, "kicked");
    this.room = result.state;
    await this.vacateSeats(before, result.state.players);
    this.world = despawnPlayer(this.world, result.removedId);
    await this.persistAndBroadcast();
    await this.flushWorld();
  }

  // 게임 중 내보내기 투표(결정 0135). 과반이 차면 스스로 나간 것과 같은 길로 보낸다. 수가 바뀐 것은 대상을 뺀 사람들에게만 보낸다.
  private async handleExpel(ws: WebSocket, seat: number, on: boolean): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const result = voteExpel(this.room, att.playerId, seat, on);
    if (!result.ok) {
      this.sendRejection(ws, att.playerId, result.error);
      return;
    }
    const changed = result.state !== this.room;
    this.room = result.state;
    if (result.passed) {
      await this.leaveMidGame(result.targetId, "kicked");
      return;
    }
    if (!changed) return;
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo(this.room.players.filter((p) => p.id !== result.targetId).map((p) => p.id));
  }

  // 신고(결정 0135): 신고한 사람이 볼 수 있던 최근 채팅을 서버가 붙인다. 저장했는지만 그 소켓에 답한다.
  private async handleReport(ws: WebSocket, seat: number, reason: ReportReason): Promise<void> {
    const att = this.attachmentOf(ws);
    const room = this.room;
    const me = room?.players.find((p) => p.id === att?.playerId);
    const target = room?.players.find((p) => p.seat === seat);
    if (!room || !me || !target || target.id === me.id || target.isBot === true) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const names = new Map(room.players.map((p) => [p.seat, p.nickname]));
    const ok = await this.logQuietly((db) => insertReport(db, {
      id: `${me.id}:${target.id}`,
      createdAt: Date.now(),
      reason,
      room: room.code,
      phase: room.phase,
      targetName: target.nickname,
      reporterName: me.nickname,
      lines: reportLines(replayFor(this.chatLog, me.seat, REPORT_LINES), names),
    }));
    this.sendTo(ws, { t: "reported", ok });
  }

  // 시작: 판정은 서버 상태와 소켓 첨부의 playerId 로만 한다(연결자 4명 이상, 방장만).
  private async handleStart(ws: WebSocket): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const now = Date.now();
    const result = startGame(this.room, att.playerId, now, cryptoRandInt, keywordPickerNow());
    if (!result.ok) {
      // 거절되면 클라이언트가 서버 view 대로 다시 그리도록 최신 state 를 함께 보낸다.
      this.sendTo(ws, { t: "error", code: result.error });
      this.sendTo(ws, { t: "state", view: buildView(this.room, att.playerId, now) });
      return;
    }
    // 판 id(D-16): 순수 beginGame 은 uuid 를 만들지 못해 워커가 붙인다. D1 games 의 id 이고 어떤 view·프레임에도 나가지 않는다.
    this.room = { ...result.state, gameId: crypto.randomUUID() };
    // 로비 위치에서 자기 의자로 걸어간다. 구간은 assigning state 뒤에 보낸다.
    this.syncLayout(now, false);
    await this.persistAndBroadcast();
    this.snapEachViewer(now);
    await this.reschedule();
    // 시작 위치와 착석 경로를 지금 저장한다(가정 A1).
    // 알람(단계 마감) 재설정이 먼저다 — 저장 쓰기 때문에 마감 알람이 늦어지지 않게.
    await this.flushWorld();
    await this.recordStart(now);
  }

  // 밤 행동·투표는 "소켓 껍데기(handleX)" 와 "본체(applyX)" 로 나뉜다(결정 0024). 자유 채팅(handleChat·applyChat)도 같은 모양이다.
  // 껍데기는 소켓 첨부에서 playerId 를 얻고 거부를 그 소켓에 알린다. 본체는 같은 규칙 함수·같은 저장·방송을 하고 실패 코드를 돌려준다.
  // 서버 봇은 본체만 부른다 — 사람과 같은 검증을 거치고(특권 없음), 거부는 알릴 소켓이 없어 버린다.

  // 밤 행동: 신원은 소켓 첨부의 playerId 뿐이고 행동 종류는 서버 저장 역할이 정한다(T-03-22).
  private async handlePick(ws: WebSocket, target: number): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const error = await this.applyPick(att.playerId, target);
    if (error !== null) this.sendRejection(ws, att.playerId, error);
  }

  // 같은 값을 다시 고르면 같은 객체라 저장·전송도 하지 않는다. 받아들여지면 전원 방송 대신 받는 사람에게만 state 를 보낸다 —
  // 전원 방송은 행동 타이밍을 흘린다(RESEARCH Pitfall 1). 예외는 산 사람 전원이 고른 그 순간 하나뿐이다(0089-26, D-11·D-13·D-25):
  // 마감이 지금 + 1.5초로 줄어드는 값은 역할과 무관하고 전원에게 같게 방송한다. 줄어든 뒤의 변경은 마감을 건드리지 않고(연장 없음) 예전처럼 받는 사람에게만 간다.
  private async applyPick(playerId: string, target: number): Promise<WsErrorCode | null> {
    if (!this.room) return "BAD_MESSAGE";
    const result = pickTarget(this.room, playerId, target);
    if (!result.ok) return result.error;
    if (result.state === this.room) return null;
    this.room = result.state;
    if (await this.maybeAdvanceEarly(Date.now(), { extend: false })) return null;
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo(pickRecipientIds(this.room, playerId));
    return null;
  }

  // 밤 의심·탈락자 예측(결정 0131). 본인에게만 답한다. 밤에는 준비 완료와 같으므로 모두 끝났는지 다시 본다.
  private async handleGuess(ws: WebSocket, target: number): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const result = placeGuess(this.room, att.playerId, target);
    if (!result.ok) {
      this.sendRejection(ws, att.playerId, result.error);
      return;
    }
    if (result.state === this.room) return;
    this.room = result.state;
    if (this.room.phase === "night" && await this.maybeAdvanceEarly(Date.now(), { extend: false })) return;
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo([att.playerId]);
  }

  private async handleNightDone(ws: WebSocket): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const result = completeNight(this.room, att.playerId);
    if (!result.ok) {
      this.sendRejection(ws, att.playerId, result.error);
      return;
    }
    if (result.state === this.room) return;
    this.room = result.state;
    if (await this.maybeAdvanceEarly(Date.now(), { extend: false })) return;
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo([att.playerId]);
  }

  // 직업 주장(09.1.1, 결정 0066-1): 신원은 소켓 첨부의 playerId 뿐이다 — 메시지에 seat·id 가 없다.
  private async handleBadge(ws: WebSocket, role: BadgeId): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const error = await this.applyBadge(att.playerId, role, Date.now());
    if (error !== null) this.sendRejection(ws, att.playerId, error);
  }

  // 규칙 함수(setBadge)만 부른다 — 실제 역할은 읽지 않는다(L18). 주장은 공개 값이라 바뀌면 모든 소켓이 각자 view 를 받는다(persistAndBroadcast).
  // 마감이 바뀌지 않으니 reschedule 은 필요 없다. 같은 값은 같은 객체라 저장·전송이 없다. 간격(BADGE_MIN_GAP_MS) 안의 요청은 오류 없이 버린다(T-09.1.1-03).
  private async applyBadge(playerId: string, role: BadgeId, now: number): Promise<WsErrorCode | null> {
    if (!this.room) return "BAD_MESSAGE";
    const key = `badge:${playerId}`;
    const last = this.writeAt.get(key);
    if (last !== undefined && now - last < BADGE_MIN_GAP_MS) return null;
    const result = setBadge(this.room, playerId, role);
    if (!result.ok) return result.error;
    if (result.state === this.room) return null;
    this.writeAt.set(key, now);
    this.room = result.state;
    await this.persistAndBroadcast();
    return null;
  }

  // 로비 의상(10-02, 결정 D-6): 신원은 소켓 첨부의 playerId 뿐이다 — 메시지에 seat·id 가 없다. 버림은 오류 프레임 없이 보낸 소켓의 최신 state 한 프레임뿐이다(L26).
  private async handleDress(ws: WebSocket, look: OutfitId): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    await this.applyDress(ws, att.playerId, look, Date.now());
  }

  // 규칙 함수(setLook)만 부른다 — 실제 역할은 읽지 않는다(L25). 의상은 공개 값이라 바뀌면 모든 소켓이 각자 view 를 받는다(persistAndBroadcast).
  // 간격(LOOK_MIN_GAP_MS) 안의 요청·규칙 거절은 사람·역할과 무관하게 같은 응답(보낸 소켓에 자기 state 한 프레임)으로 버린다. 같은 값은 같은 객체라 저장·전송이 없다.
  private async applyDress(ws: WebSocket, playerId: string, look: OutfitId, now: number): Promise<void> {
    if (!this.room) return;
    const key = `dress:${playerId}`;
    const last = this.writeAt.get(key);
    const result = last !== undefined && now - last < LOOK_MIN_GAP_MS ? null : setLook(this.room, playerId, look);
    if (result === null || !result.ok) {
      this.sendTo(ws, { t: "state", view: buildView(this.room, playerId, now) });
      return;
    }
    if (result.state === this.room) return;
    this.writeAt.set(key, now);
    this.room = result.state;
    await this.persistAndBroadcast();
  }

  private async handleAnimalPick(ws: WebSocket, animal: AnimalId): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const actor = this.room.players.find((p) => p.id === att.playerId);
    if (actor === undefined || actor.connId !== att.connId) return;
    const now = Date.now();
    const key = `animal:${att.playerId}`;
    const last = this.writeAt.get(key);
    const next = last !== undefined && now - last < ANIMAL_PICK_MIN_GAP_MS
      ? null
      : setAnimal(this.room, att.playerId, animal);
    if (next === null) {
      // 동시 선택으로 동물이 이미 사용 중이면 보낸 쪽에 최신 목록을 돌려준다.
      this.sendTo(ws, { t: "state", view: buildView(this.room, att.playerId, now) });
      return;
    }
    if (next === this.room) return;
    this.writeAt.set(key, now);
    this.room = next;
    await this.persistAndBroadcast();
  }

  // 배포 전에 열린 클라이언트의 맵 선택 입력은 현재 상태로 응답한다.
  private replyToLegacyMapPick(ws: WebSocket): void {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    this.sendTo(ws, { t: "state", view: buildView(this.room, att.playerId, Date.now()) });
  }

  // 다시 하기 준비(11-08, 결정 D-12): 신원은 소켓 첨부의 playerId 뿐이다. 거절은 사유(방장 아님·단계·판 번호·쉬는 사람…)와 무관하게 같은 응답 —
  // 오류 프레임 없이 보낸 소켓의 최신 state 한 프레임(L40). 같은 값(상태 불변)은 프레임 0. 바뀌면 저장 뒤 모두에게 각자의 view.
  private async handleReady(ws: WebSocket, on: boolean, round: number): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const result = setReady(this.room, att.playerId, on, round);
    if (!result.ok) {
      this.sendTo(ws, { t: "state", view: buildView(this.room, att.playerId, Date.now()) });
      return;
    }
    if (result.state === this.room) return;
    this.room = result.state;
    await this.persistAndBroadcast(); // 마지막 사람의 불도 먼저 켜 보인다
    if (allAgain(this.room)) await this.startAgain(this.room.hostId, round);
  }

  // 방장이 결과를 닫고 대기실로 간다(결정 0132). 거절 응답은 handleReady 와 같다.
  private async handleToLobby(ws: WebSocket, round: number): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const now = Date.now();
    const result = backToLobby(this.room, att.playerId, round);
    if (result.ok) await this.returnToLobby(result.state, now);
    else this.sendTo(ws, { t: "state", view: buildView(this.room, att.playerId, now) });
  }

  // 다시 하기 시작(11-08, 결정 D-12·D-15): 게이트는 전부 규칙 함수(rematch)가 서버 상태로 판정한다. 거절 응답은 handleReady 와 같다(L40, T-11-27·T-11-28).
  // 후처리 순서가 계약이다: 방 교체 → 채팅 저장 키 전부 삭제 → 메모리 사본·도배 기록·유령 snap 기록·저장 간격 기록 비우기 → 월드를 새 참가자 입장 지점으로 다시 만들기
  // → 저장·방송(참가자는 assigning view) → 참가자 소켓 각자에게 snap(emitWorld 가 아니라 snapEachViewer: assigning 은 지도 단계가 아니라 emitWorld 의 받는 사람 집합이 비어 있다) → 알람 → 월드 저장.
  private async handleRematch(ws: WebSocket, round: number): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    if (await this.startAgain(att.playerId, round)) return;
    this.sendTo(ws, { t: "state", view: buildView(this.room, att.playerId, Date.now()) });
  }

  /** 새 판을 시작한다. 방장이 직접 누르거나 모두가 한 판 더를 눌렀을 때 온다. 조건이 맞지 않으면 false */
  private async startAgain(hostId: string, round: number): Promise<boolean> {
    if (!this.room) return false;
    const now = Date.now();
    const result = rematch(this.room, hostId, round, now, cryptoRandInt, keywordPickerNow());
    if (!result.ok) return false;
    this.room = { ...result.state, gameId: crypto.randomUUID() }; // 새 판은 새 판 id(D-16)
    await this.deleteChatKeys([...(await this.ctx.storage.list({ prefix: CHAT_KEY_PREFIX })).keys()]);
    this.dropChat();
    this.ghostSnapped.clear();
    this.writeAt.clear();
    // 새 참가자만 새 맵에 세우고 재즈 바에서 첫 착석 경로를 만든다.
    this.world = respawnAll(this.world, this.room.players, now, this.mapDef());
    this.syncLayout(now, false);
    await this.persistAndBroadcast({ includeBench: true }); // 쉬는 사람도 이 한 번은 자기 전용 state 를 받는다
    this.markWorldDirty();
    this.snapEachViewer(now);
    await this.reschedule();
    await this.flushWorld();
    await this.recordStart(now);
    return true;
  }

  // 귓속말(09.1.1, 결정 0066-2): 신원은 소켓 첨부의 playerId 뿐이다 — 메시지에 보낸 사람 seat·id 가 없다(대상 seat 만 있다).
  private async handleWhisper(ws: WebSocket, to: number, text: string): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const error = await this.applyWhisper(att.playerId, to, text, Date.now());
    if (error !== null) this.sendRejection(ws, att.playerId, error);
  }

  // 규칙 함수(sendWhisper)가 검사하고 본문을 RoomState.whispers 에 보관한다(O-20). 받는 사람은 audience 한 번으로 정해 당사자 둘(보낸·받은 사람)과 나머지로 나눈다 —
  // 본문 줄(k whisper)은 당사자 마스크, 사실 줄(k whispered, 본문 없음)은 나머지 마스크로 같은 seq 에 저장하고 그 집합 그대로 보낸다(복원도 같은 마스크).
  // persistAndBroadcast 를 부르지 않는다 — 보낸 사람 본인 외에는 state 가 가지 않고 '누가 썼다' 는 신호는 사실 줄뿐이다. 연결이 끊긴 대상에게도 저장된다(O-5).
  private async applyWhisper(playerId: string, to: number, text: string, now: number): Promise<WsErrorCode | null> {
    if (!this.room) return "BAD_MESSAGE";
    const result = sendWhisper(this.room, playerId, to, text, now);
    if (!result.ok) return result.error;
    this.room = result.state;
    await this.ctx.storage.put("room", this.room);
    const room = this.room;
    const target = room.players.find((p) => p.seat === to);
    const everyone = audience(room, { k: "chat", ch: "all" });
    const party = new Set<string>([playerId, ...(target ? [target.id] : [])]);
    const others = new Set([...everyone].filter((id) => !party.has(id)));
    const sender = room.players.find((p) => p.id === playerId);
    if (!sender) return null;
    const appended = appendWhisperPair(this.chatLog, {
      seat: sender.seat,
      to,
      text: result.record.text,
      at: now,
      n: room.day ?? 0,
      partyMask: seatMask(room.players, party),
      othersMask: seatMask(room.players, others),
    });
    this.chatLog = appended.log;
    await this.ctx.storage.put(chatKey(appended.body.g), appended.body);
    await this.ctx.storage.put(chatKey(appended.fact.g), appended.fact);
    if (appended.evicted.length > 0) await this.deleteChatKeys(appended.evicted.map(chatKey));
    this.deliver(party, { t: "chat", ...toWire(appended.body) });
    this.deliver(others, { t: "chat", ...toWire(appended.fact) });
    // 보낸 사람 본인에게만 '오늘 보냄' state 를 준다(me.whisperUsed). 다른 소켓에는 state 가 가지 않는다.
    this.sendViewTo([playerId]);
    return null;
  }

  // 유언(9페이즈, WILL-01, 결정 0061-10): 신원은 소켓 첨부의 playerId 뿐이다 — 메시지에 seat·id 가 없다(T-09-28).
  private async handleWill(ws: WebSocket, text: string): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const error = await this.applyWill(att.playerId, text, Date.now());
    if (error !== null) this.sendRejection(ws, att.playerId, error);
  }

  // 마감이 바뀌지 않으니 reschedule 은 필요 없다. 검사는 규칙 함수(saveWill)가 하고, 받아들이면 저장한 본인 소켓에만 state 를 보낸다 —
  // persistAndBroadcast 를 부르지 않는다(L7): 전원 방송이나 '누군가 썼다' 는 타이밍이 다른 폰에 새면 안 된다. 같은 값은 같은 객체라 저장·전송이 없다.
  // 간격(WILL_MIN_GAP_MS) 안의 요청은 상태를 바꾸지 않고 오류 없이 버린다(T-09-27). 봇도 같은 본체를 지난다(특권 없음).
  private async applyWill(playerId: string, text: string, now: number): Promise<WsErrorCode | null> {
    if (!this.room) return "BAD_MESSAGE";
    const key = `will:${playerId}`;
    const last = this.writeAt.get(key);
    if (last !== undefined && now - last < WILL_MIN_GAP_MS) return null;
    const result = saveWill(this.room, playerId, text);
    if (!result.ok) return result.error;
    if (result.state === this.room) return null;
    this.writeAt.set(key, now);
    this.room = result.state;
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo([playerId]);
    return null;
  }

  // 키워드 답(23페이즈, D-07): 신원은 소켓 첨부의 playerId 뿐이다 — 메시지에 seat·id 가 없다(T-23-21).
  private async handleAnswer(ws: WebSocket, text: string, final: boolean): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const error = await this.applyAnswer(att.playerId, text, final, Date.now());
    if (error !== null) this.sendRejection(ws, att.playerId, error);
  }

  // applyWill 과 같은 모양이다(D-10, T-23-19): 받아들여도 전원 방송(persistAndBroadcast)을 부르지 않는다 — 저장 한 번 + 보낸 본인에게만 sendViewTo.
  // 누가 썼다·냈다는 타이밍이 다른 폰에 새면 안 되고 DO 쓰기 예산(결정 0076)도 지킨다. 마감은 사람 전원이 확정한 그 순간에만 줄어든다(maybeAdvanceEarly, 0089-26·D-11) — 그때는 전원 방송 + reschedule 이고 그 밖에는 reschedule 도 없다.
  // 초안과 확정의 전송 간격은 따로 센다. 간격은 수락·거절 모두 기록하고, 간격 안의 요청은 오류 없이 버린다.
  private async applyAnswer(playerId: string, text: string, final: boolean, now: number, source: "player" | "bot" = "player"): Promise<WsErrorCode | null> {
    if (!this.room) return "BAD_MESSAGE";
    const key = `answer${final ? "F" : "D"}:${playerId}`;
    const last = this.writeAt.get(key);
    if (last !== undefined && now - last < ANSWER_MIN_GAP_MS) return null;
    this.writeAt.set(key, now);
    const result = submitAnswer(this.room, playerId, text, final, source);
    if (!result.ok) return result.error;
    if (result.state === this.room) return null;
    this.room = result.state;
    if (await this.maybeAdvanceEarly(now, { extend: false })) return null;
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo([playerId]);
    return null;
  }

  // 쪽지(9페이즈, NIGHT-12, 결정 0061-9): 신원은 소켓 첨부의 playerId 뿐이고 쪽지에 작성자는 저장하지 않는다(익명).
  private async handleNote(ws: WebSocket, text: string): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const error = await this.applyNote(att.playerId, text, Date.now());
    if (error !== null) this.sendRejection(ws, att.playerId, error);
  }

  // applyWill 과 같은 모양이다. 받아들이면 산 마피아 소켓에만 state 를 보낸다 — 유령에게도 보내지 않는다(쪽지는 아침 카드가 공개 시점, L7).
  // persistAndBroadcast 를 부르지 않는다. 간격 키는 `note:{id}` — 마피아마다 따로라 B 가 A 직후에 덮어쓸 수 있다(마지막 저장이 이김).
  private async applyNote(playerId: string, text: string, now: number): Promise<WsErrorCode | null> {
    if (!this.room) return "BAD_MESSAGE";
    const key = `note:${playerId}`;
    const last = this.writeAt.get(key);
    if (last !== undefined && now - last < WILL_MIN_GAP_MS) return null;
    const result = saveNote(this.room, playerId, text);
    if (!result.ok) return result.error;
    if (result.state === this.room) return null;
    this.writeAt.set(key, now);
    this.room = result.state;
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo(noteRecipientIds(this.room));
    return null;
  }

  // 의심 표시를 붙이거나 뗀 사람은 소켓 첨부의 playerId 로 정한다.
  private async handleSuspect(ws: WebSocket, target: number, remove?: true): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const error = await this.applySuspect(att.playerId, target, Date.now(), remove);
    if (error !== null) this.sendRejection(ws, att.playerId, error);
  }

  // 규칙 함수(stickNote)가 검사하고 서버 전용 RoomState.notes 에 보관한다. 종이는 공개 값이라 받아들이면 모든 소켓이 각자 view 를 받는다(persistAndBroadcast, applyPoint 선례).
  // 저장 상태가 달라진 요청만 모든 화면에 반영한다.
  private async applySuspect(playerId: string, target: number, now: number, remove = false): Promise<WsErrorCode | null> {
    if (!this.room) return "BAD_MESSAGE";
    // 옮기기는 횟수 제한이 없어 받아들일 때마다 저장 1회 + 전원 방송이다(결정 0076 쓰기 예산) — 한 사람의 요청 간격(SUSPECT_MIN_GAP_MS) 안은 오류 없이 버린다.
    // 받아들임·거절 모두 시각을 기록한다(applyAnswer 와 같은 writeAt 맵 — 다시 하기가 비운다).
    const key = `suspect:${playerId}`;
    const last = this.writeAt.get(key);
    if (last !== undefined && now - last < SUSPECT_MIN_GAP_MS) return null;
    this.writeAt.set(key, now);
    const result = stickNote(this.room, this.world, playerId, target, now, remove);
    if (!result.ok) return result.error;
    if (result.state === this.room) return null;
    this.room = result.state;
    await this.persistAndBroadcast();
    return null;
  }

  // 지목(8페이즈, DAY-04): 신원은 소켓 첨부의 playerId 뿐이다 — 메시지에 seat·id 가 없다(T-08-04).
  private async handlePoint(ws: WebSocket, target: number): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const error = await this.applyPoint(att.playerId, target, Date.now());
    if (error !== null) this.sendRejection(ws, att.playerId, error);
  }

  // 동시 지목(결정 0130-2): 메시지는 기존 point 를 단계별로 분기한다. 방송 규율은 아래 applyRunoffVote 와 같다 —
  // 첫 선택은 고른 사람 수(day.picked)가 모두에게 바뀌므로 전원이 각자 view 를 받고, 바꾼 선택은 본인(me.point)에게만 보낸다.
  // 전원이 고르면 마감이 앞당겨진다(maybeAdvanceEarly). 바꿔도 연장하지 않는다.
  private async applyPoint(playerId: string, target: number, now: number): Promise<WsErrorCode | null> {
    if (!this.room) return "BAD_MESSAGE";
    if (this.room.phase === "runoff") return this.applyRunoffVote(playerId, target, now);
    if (this.room.phase === "showdown") return this.applyShowdownPoint(playerId, target, now);
    const pickedBefore = this.room.players.find((p) => p.id === playerId)?.nominate !== undefined;
    const result = castPoint(this.room, playerId, target);
    if (!result.ok) return result.error;
    if (result.state === this.room) return null;
    this.room = result.state;
    if (await this.maybeAdvanceEarly(now, { extend: false })) return null;
    if (!pickedBefore) {
      await this.persistAndBroadcast();
      return null;
    }
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo([playerId]);
    return null;
  }

  // 동점 결선(결정 0066-4): 메시지는 기존 point 를 단계별로 분기한다.
  // 방송 규율: 그 사람의 첫 표는 day.runoff.voted(던진 좌석 목록)가 모두에게 바뀌므로 전원이 각자 view 를 받는다.
  // 이미 던진 사람이 값을 바꾸면 공개 값은 그대로이고 바뀌는 것은 본인 값(me.ballot)뿐이다 — 전원에게 보내면 '누군가 마음을 바꿨다' 는 타이밍이 샌다.
  private async applyRunoffVote(playerId: string, target: number, now: number): Promise<WsErrorCode | null> {
    if (!this.room) return "BAD_MESSAGE";
    const castBefore = this.room.players.find((p) => p.id === playerId)?.runoffVote !== undefined;
    const result = castRunoffVote(this.room, playerId, target, now);
    if (!result.ok) return result.error;
    if (result.state === this.room) return null;
    this.room = result.state;
    if (await this.maybeAdvanceEarly(now, { extend: false })) return null;
    if (!castBefore) {
      await this.persistAndBroadcast();
      return null;
    }
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo([playerId]);
    return null;
  }

  // 마지막 3인 동시 지목(결정 0066-5): 메시지는 기존 point 를 단계별로 분기한다.
  // 방송 규율(applyRunoffVote 와 같다): 그 사람의 첫 표는 day.showdown.voted(던진 좌석 목록)가 모두에게 바뀌므로 전원이 각자 view 를 받는다.
  // 이미 던진 사람이 값을 바꾸면 공개 값은 그대로이고 바뀌는 것은 본인 값(me.ballot)뿐이다 — 전원에게 보내면 '누군가 마음을 바꿨다' 는 타이밍이 샌다.
  private async applyShowdownPoint(playerId: string, target: number, now: number): Promise<WsErrorCode | null> {
    if (!this.room) return "BAD_MESSAGE";
    const castBefore = this.room.players.find((p) => p.id === playerId)?.showdownPick !== undefined;
    const result = castShowdownPoint(this.room, playerId, target, now);
    if (!result.ok) return result.error;
    if (result.state === this.room) return null;
    this.room = result.state;
    if (await this.maybeAdvanceEarly(now, { extend: false })) return null;
    if (!castBefore) {
      await this.persistAndBroadcast();
      return null;
    }
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo([playerId]);
    return null;
  }

  // 찬반(8페이즈, DAY-06): 신원은 소켓 첨부의 playerId 뿐이다(T-08-04).
  private async handleVerdict(ws: WebSocket, agree: boolean): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const error = await this.applyVerdict(att.playerId, agree);
    if (error !== null) this.sendRejection(ws, att.playerId, error);
  }

  // 생사 투표(결정 0130-4): 첫 표는 던진 좌석(day.voted)이 모두에게 바뀌므로 전원이 받고, 바꾼 표는 본인에게만 보낸다 —
  // 전원에게 보내면 '누군가 마음을 바꿨다' 는 타이밍이 샌다. 전원이 던지면 마감이 1.5초 뒤로 당겨지고, 바꿔도 연장하지 않는다.
  private async applyVerdict(playerId: string, agree: boolean): Promise<WsErrorCode | null> {
    if (!this.room) return "BAD_MESSAGE";
    const castBefore = this.room.players.find((p) => p.id === playerId)?.verdictVote !== undefined;
    const result = castVerdict(this.room, playerId, agree);
    if (!result.ok) return result.error;
    if (result.state === this.room) return null;
    this.room = result.state;
    if (await this.maybeAdvanceEarly(Date.now(), { extend: false })) return null;
    if (!castBefore) {
      await this.persistAndBroadcast();
      return null;
    }
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo([playerId]);
    return null;
  }

  /**
   * 일찍 넘어가기(0089-26, D-11): 순수 shrinkDeadline 이 마감을 줄였으면 저장·전원 방송·알람 이동을 한 번에 하고 true. 줄지 않았으면 아무것도 하지 않고 false —
   * 부른 쪽이 예전 저장·전송을 이어 한다. 줄어드는 순간에만 방송하고 값(phaseEndsAt)은 역할과 무관해 모든 사람에게 같다(T-23-28).
   * extend 는 항상 false 로 부른다 — 바꾼 선택은 본인에게만 가는 정보라 연장 방송이 새 신호가 된다(D-25, 결정 0130-4).
   * 봇도 같은 apply* 본체를 지나므로 봇의 마지막 표·pick 이 조건을 채우는 경우도 여기서 처리된다. 봇 계획 키는 shrinkDeadline 이 새 마감으로 같이 갈아 끼운다(Pitfall 5).
   */
  private async maybeAdvanceEarly(now: number, opts: { extend: boolean }): Promise<boolean> {
    if (!this.room) return false;
    const next = shrinkDeadline(this.room, now, opts);
    if (next === this.room) return false;
    this.room = next;
    await this.persistAndBroadcast();
    await this.reschedule();
    return true;
  }

  private async handleRoleReady(ws: WebSocket): Promise<void> {
    const att = this.attachmentOf(ws);
    const before = this.room;
    if (!att || !before) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const ready = confirmRole(before, att.playerId);
    if (!ready.ok) {
      this.sendRejection(ws, att.playerId, ready.error);
      return;
    }
    if (ready.state === before) return;
    if (allRolesReady(ready.state)) {
      const now = Date.now();
      this.room = tick({ ...ready.state, phaseEndsAt: now }, now, cryptoRandInt);
      await this.afterTransition(before, now);
      return;
    }
    this.room = ready.state;
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo([att.playerId]);
  }

  private async handlePhaseSkip(ws: WebSocket, opensAt: number | undefined, on: boolean): Promise<void> {
    const att = this.attachmentOf(ws);
    const before = this.room;
    if (!att || !before || before.players.find((player) => player.id === att.playerId)?.connId !== att.connId) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const now = Date.now();
    const result = opensAt === undefined ? { ok: false, error: "WRONG_PHASE" } as const
      : votePhaseSkip(before, att.playerId, opensAt, on, now);
    if (!result.ok) {
      this.sendRejection(ws, att.playerId, result.error);
      return;
    }
    if (result.state === before) return;
    // 전원 동의는 자연 마감과 같은 판정 경로를 탄다. 순차 지목에서는 현재 미확정 차례만 기권 처리된다.
    if (result.unanimous) {
      this.room = tick({ ...result.state, phaseEndsAt: now }, now, cryptoRandInt);
      await this.afterTransition(before, now);
      return;
    }
    this.room = result.state;
    await this.persistAndBroadcast();
  }

  // 서버 봇 행동 실행(결정 0024): 때가 된 행동을 꺼내 남은 계획을 먼저 저장하고, 봇 id 로 같은 apply* 를 부른다.
  // 거부(RATE_LIMITED 포함)는 버린다 — 알릴 소켓이 없을 뿐 사람 메시지가 거부된 것과 같다.
  private async runDueBots(now: number): Promise<void> {
    if (!this.room) return;
    const current = phaseKey(this.room);
    const { state, due } = takeDueBotSteps(this.room, now);
    if (due.length === 0) return;
    this.room = state;
    await this.ctx.storage.put("room", this.room);
    for (const step of due) {
      if (!this.room || phaseKey(this.room) !== current) break;
      await this.actAsBot(step);
    }
  }

  private async actAsBot(step: BotStep): Promise<void> {
    const act = step.act;
    const room = this.room;
    if (!room) return;
    switch (act.t) {
      // 자유 채팅도 사람과 같은 본체를 지난다(특권 없음, 결정 0024): 단계 키는 지금 서버 단계에서 만들고, 거절(phase·D5)은 알릴 소켓이 없어 버린다.
      case "chat": {
        const bot = act.discussionLine !== undefined && room.phase === "discussion" && useSoloBotStrategy(room)
          ? room.players.find((p) => p.id === step.botId) : undefined;
        // 이번 판에 이미 나온 말은 되풀이하지 않는다(결정 0138)
        const said = this.chatLog.records.flatMap((line) => line.ch === "all" && line.k === undefined ? [line.text] : []);
        const text = bot !== undefined && act.discussionLine !== undefined
          ? soloBotDiscussion(room, bot, act.discussionLine, said) ?? freshBotLine(act.text, BOT_CHAT_LINES, said)
          : room.phase === "defense" && useSoloBotStrategy(room) ? freshBotLine(act.text, BOT_DEFENSE_MORE, said) : act.text;
        await this.applyChat(step.botId, text, phaseKey({ phase: room.phase, day: room.day, round: roundOf(room) }), Date.now());
        return;
      }
      // 마피아 봇은 실행 시점 상태로 대상을 다시 구한다(결정 0061-18): 동료(사람 포함)가 먼저 고른 대상을 따라간다. 값이 없으면 계획의 대상.
      // 같은 applyPick 본체를 지나므로 특권이 없다(결정 0024-6).
      case "pick": {
        const bot = room.players.find((p) => p.id === step.botId);
        const target = bot?.role === "mafia" ? (botMafiaTarget(room, bot) ?? act.target) : act.target;
        await this.applyPick(step.botId, target);
        return;
      }
      // 8페이즈(결정 0060-13): 토론 끝내기·지목·찬반도 사람과 같은 본체를 지난다(특권 없음, 결정 0024-6). 거부는 알릴 소켓이 없어 버린다.
      case "endDiscussion":
        // 이전에 저장된 봇 계획만 처리된다. 건너뛰기 집계에는 봇이 참여하지 않는다.
        return;
      // 9페이즈 보완(09-24): 채팅 줄 직전 입력 중 켜짐. 사람의 typing 메시지와 같은 relayTyping 본체를 지난다(꺼짐은 보내지 않는다 — 줄이 오면 클라이언트가 지운다). 유언·쪽지 행동에는 붙이지 않는다(WILL-01).
      case "typing":
        this.relayTyping(step.botId, true);
        return;
      // 9페이즈(결정 0061-18): 유언 한 줄은 사람과 같은 applyWill 본체를 지난다(500ms 간격·단계·생존 검사, 특권 없음). 거부는 버린다.
      case "will":
        await this.applyWill(step.botId, act.text, Date.now());
        return;
      case "point":
        await this.applyPoint(step.botId, act.target, Date.now());
        return;
      case "verdict":
        await this.applyVerdict(step.botId, act.agree);
        return;
      case "answer":
        await this.applyAnswer(step.botId, act.text, true, Date.now(), "bot");
        return;
      case "suspect":
        await this.applySuspect(step.botId, act.target, Date.now());
        return;
      default: {
        // 새 봇 행동을 BotAct 에 더하고 여기를 빠뜨리면 컴파일이 실패한다(Pitfall 15).
        const unhandled: never = act;
        void unhandled;
        return;
      }
    }
  }

  // 테스트 방 방장 도구(결정 0022). 신원은 소켓 첨부의 playerId 뿐이다 — 메시지에서 seat·방장 여부를 읽지 않는다.
  // 일반 방은 error 프레임만(state·저장·방송 없음): 이 기능이 없는 방에서는 알 수 없는 메시지와 같게 보인다.
  // 그 밖의 거부는 sendRejection(오류 + 그 소켓에만 최신 state).
  // 기본판(결정 0072, D-05)에서 꺼진 메시지(badge·whisper)의 거절: 보낸 소켓에만 오류 한 프레임 — state·저장·방송·채팅 줄 없음.
  // 처리기 본체(handleBadge·handleWhisper)는 지우지 않는다. 판 규칙 RULES 에서 값을 켜면 이 문이 열린다.
  private rejectDisabled(ws: WebSocket): void {
    this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
  }

  private rejectTestTool(ws: WebSocket, playerId: string, code: WsErrorCode): void {
    if (code === "BAD_MESSAGE" && !testFeaturesEnabled(this.room)) this.sendTo(ws, { t: "error", code });
    else this.sendRejection(ws, playerId, code);
  }

  // 다음 단계로 넘기기: 마감을 지금으로 당겨 tick 으로 정상 마감과 같은 경로를 탄다. 모든 소켓이 각자 view 를 받고 알람이 새 마감으로 옮겨진다.
  private async handleTestSkip(ws: WebSocket): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const result = skipPhase(this.room, att.playerId, Date.now(), cryptoRandInt);
    if (!result.ok) {
      this.rejectTestTool(ws, att.playerId, result.error);
      return;
    }
    const prev = this.room;
    this.room = result.state;
    await this.afterTransition(prev, Date.now());
  }

  // 대기실로 되돌리기: 같은 방·같은 사람(소켓은 닫지 않는다). 알람은 방 만료로 옮겨진다.
  private async handleTestReset(ws: WebSocket): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const result = resetToLobby(this.room, att.playerId);
    if (!result.ok) {
      this.rejectTestTool(ws, att.playerId, result.error);
      return;
    }
    await this.returnToLobby(result.state, Date.now());
  }

  /** 대기실 상태·입장 위치·채팅 정리를 함께 저장해 재연결에서도 이전 판이 이어지지 않는다. */
  private async returnToLobby(next: RoomState, now: number): Promise<void> {
    const world = respawnAll(this.world, next.players, now, this.mapDef());
    await this.ctx.storage.transaction(async (txn) => {
      const keys = [...(await txn.list({ prefix: CHAT_KEY_PREFIX })).keys()];
      for (let start = 0; start < keys.length; start += CHAT_DELETE_MAX) {
        await txn.delete(keys.slice(start, start + CHAT_DELETE_MAX));
      }
      await txn.put({ room: next, world: compactWorld(world, now) });
      await txn.setAlarm(nextWakeAt(next));
    });
    this.dropWorld();
    this.room = next;
    this.world = world;
    this.dropChat();
    this.ghostSnapped.clear();
    this.writeAt.clear();
    this.broadcast();
    this.emitWorld(snapFrame(world, next.players, now));
    await this.reschedule();
  }

  // 내 직업 고르기: 성공하면 방장 소켓에만 state 를 보낸다(대기실의 다른 사람 view 는 바뀌지 않는다). 같은 값이면 저장·전송하지 않는다.
  private async handleTestRole(ws: WebSocket, role: RoleId | null): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const result = setTestRole(this.room, att.playerId, role);
    if (!result.ok) {
      this.rejectTestTool(ws, att.playerId, result.error);
      return;
    }
    if (result.state === this.room) return;
    this.room = result.state;
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo([att.playerId]);
  }

  // 봇 투표 규칙 고르기(P-13): handleTestRole 과 같다 — 성공하면 방장 소켓에만 state 를 보내고, 같은 값이면 저장·전송하지 않는다. 마감이 안 바뀌어 알람은 그대로다.
  private async handleTestBotVote(ws: WebSocket, exec: BotVoteExec, pick: BotVotePick): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const result = setBotVote(this.room, att.playerId, exec, pick);
    if (!result.ok) {
      this.rejectTestTool(ws, att.playerId, result.error);
      return;
    }
    if (result.state === this.room) return;
    this.room = result.state;
    await this.ctx.storage.put("room", this.room);
    this.sendViewTo([att.playerId]);
  }

  // 서버 봇 수 맞추기(결정 0024): 대기실 인원이 바뀌므로 모든 소켓이 각자 view 를 받는다. 같은 수(잘린 결과가 지금과 같음)면 저장·전송하지 않는다.
  private async handleTestBots(ws: WebSocket, count: number): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const before = this.room.players;
    const result = setBotCount(this.room, att.playerId, count, () => crypto.randomUUID(), cryptoRandInt, cryptoRandInt);
    if (!result.ok) {
      this.rejectTestTool(ws, att.playerId, result.error);
      return;
    }
    if (result.state === this.room) return;
    this.room = result.state;
    await this.vacateSeats(before, result.state.players);
    const spawned = this.syncWorldPlayers(Date.now());
    await this.persistAndBroadcast();
    // 새 봇은 자기 seat 의 입장 지점에 서고, 방장 소켓은 state 다음에 그 한 점 구간을 받는다. 뺀 봇은 world 에서 지워졌다.
    for (const { seat, seg } of spawned) this.emitWorld(moveFrame(seat, seg));
    this.markWorldDirty();
    await this.reschedule();
  }

  // 거절되면 클라이언트가 서버 view 대로 다시 그리도록 error 뒤에 최신 state 를 보낸다(handleStart 선례).
  private sendRejection(ws: WebSocket, playerId: string, code: WsErrorCode): void {
    if (!this.room) return;
    this.sendTo(ws, { t: "error", code });
    this.sendTo(ws, { t: "state", view: buildView(this.room, playerId, Date.now()) });
  }

  /** 만료면 소켓을 닫고 지운다. 아니면 tick 으로 단계를 따라잡고, 바뀌면 저장 → 방송 → 알람 재설정. */
  private async advance(now: number): Promise<void> {
    const room = this.room;
    if (!room) return;
    // 만료, 또는 게임 중 사람이 모두 끊긴 지 EMPTY_GAME_CLOSE_MS 가 지난 방(결정 0076)은 닫고 지운다.
    if (now >= room.expiresAt || now >= emptyGameCloseAt(room)) {
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.close(CLOSE_CODES.REMOVED, "room_closed");
        } catch {
          // 이미 닫힌 소켓은 무시한다.
        }
      }
      await this.eraseRoom();
      return;
    }
    // 자리 비움·이탈 탈락(결정 0130)을 먼저 반영한다 — 기다리던 사람이 빠져 마감이 당겨지면 이어지는 tick 이 넘긴다.
    // 난수는 여기서만 넣는다 — 아침 판정(03-03)의 동률·문구 추첨
    const next = tick(applyAbsence(this.detachSilent(room, now), now, cryptoRandInt), now, cryptoRandInt);
    // 방장 이양(D-17)은 단계 전환과 무관하게 같은 호출에서 맞춘다(멱등). 어떤 진입점이든 advance 를 지난다.
    // 대기실 정리(D-18)는 이양 뒤에 적용한다 — 옛 방장도 같은 규칙을 받는다. 게임 중·결과 단계는 pruneLobby 가 건드리지 않는다.
    const hosted = resolveHost(next, now);
    const lobbyPruned = pruneLobby(hosted, now);
    // 쉬는 사람 정리(11-08)는 단계와 무관하다. 쉬는 사람은 월드에 없고 다른 소켓의 view 에도 없으므로 정리만으로는 방송하지 않는다.
    const benchPruned = pruneBench(lobbyPruned.state, now);
    if (next !== room) {
      this.room = benchPruned.state;
      await this.vacateSeats(room.players, benchPruned.state.players);
      this.despawnRemoved(lobbyPruned.removedIds);
      await this.afterTransition(room, now);
      if (lobbyPruned.removedIds.length > 0) await this.flushWorld();
      return;
    }
    if (benchPruned.state !== room) {
      this.room = benchPruned.state;
      await this.vacateSeats(room.players, benchPruned.state.players);
      this.despawnRemoved(lobbyPruned.removedIds);
      if (lobbyPruned.state !== room || this.room.phase === "lobby") await this.persistAndBroadcast();
      else await this.ctx.storage.put("room", this.room);
      await this.reschedule();
      if (lobbyPruned.removedIds.length > 0) await this.flushWorld();
    }
    // 위치는 단계가 바뀌었는지와 무관하게 '지금 단계가 요구하는 모습'으로 맞춘다(멱등, 알람 따라잡기·퇴거에도 안전).
    // 새 유령 snap 은 전환 때만 보낸다: 퇴거로 비워진 ghostSnapped 때문에 깨어날 때마다 같은 snap 을 다시 보내지 않는다(08 동작 유지).
    this.syncLayout(now);
  }

  /**
   * 좌석이 비는 모든 경로(나가기·내보내기·봇 줄이기·대기실 자동 정리)가 지나는 한 곳(07 리뷰 WR-01): before 에 있었고 after 에 없는 사람의 좌석 비트를
   * 보관 줄의 수신자 마스크에서 지우고 바뀐 레코드만 다시 저장한다. 다음 입장자가 같은 좌석을 받아도 자기 입장 전 줄을 복원받지 않는다.
   * 결과 단계의 나가기는 사람을 지우지 않고 left 로 표시만 하므로(좌석 유지) 여기를 지나도 아무것도 바뀌지 않는다.
   */
  private async vacateSeats(before: readonly { id: string; seat: number }[], after: readonly { id: string }[]): Promise<void> {
    const kept = new Set(after.map((p) => p.id));
    for (const p of before) {
      if (kept.has(p.id)) continue;
      const cleared = clearSeat(this.chatLog, p.seat);
      if (cleared.changed.length === 0) continue;
      this.chatLog = cleared.log;
      // put(entries) 도 한 번에 128개까지다 — deleteChatKeys 와 같은 크기로 나눈다.
      for (let i = 0; i < cleared.changed.length; i += CHAT_DELETE_MAX) {
        await this.ctx.storage.put(Object.fromEntries(cleared.changed.slice(i, i + CHAT_DELETE_MAX).map((r) => [chatKey(r.g), r])));
      }
    }
  }

  // 정리로 지워진 사람의 월드 자리를 걷는다(D-18). 저장은 호출한 쪽이 flushWorld 로 한다.
  private despawnRemoved(ids: readonly string[]): void {
    for (const id of ids) this.world = despawnPlayer(this.world, id);
    if (ids.length > 0) this.markWorldDirty();
  }

  // 단계 마감·토론 끝내기·테스트 넘기기는 착석 확인, 상태 방송, 보는 사람별 위치와 사망 카드 전송 순서를 공유한다.
  // prev 는 전환 전 상태다 — 사망은 전후 alive 비교로 찾는다(처형·암살 한 길, 알람 따라잡기로 여러 단계를 지나도 사망마다 한 번).
  private async afterTransition(prev: RoomState, now: number): Promise<void> {
    const phase = this.room?.phase;
    // 역할 확인을 앞당기거나 예전 판을 이어도 단계 상태보다 먼저 의자를 맞춘다.
    const seated = phase !== "assigning" && this.syncLayout(now, false);
    if (seated) await this.flushWorld();
    if (this.captureHomeNow()) await this.flushWorld();
    this.fillChalk(prev);
    await this.persistAndBroadcast();
    // 밤의 가시 좌석은 입장 시 본인만, 종료 시 기존 생존/관전 규칙으로 돌아온다.
    const nightBoundary = phase !== prev.phase && (phase === "night" || prev.phase === "night" || phase === "morning");
    this.syncPositions(now, seated || nightBoundary);
    await this.emitDeathCards(prev, now);
    // 판 기록 행은 여기서(동기로, 전환 직후 상태로) 만들고, 삽입은 알람 재설정 뒤에 기다린다(WR-04) — 판 진행·알람에 지연이 없다.
    const gameRow = this.gameRowFor(prev);
    await this.reschedule();
    await this.recordGame(gameRow);
    if (this.room !== null && prev.phase !== "ended" && this.room.phase === "ended") await this.recordFinish(this.room, "ended", await this.playersOf(this.room));
  }

  // 시작한 판·끝난 판 기록(결정 0130, 1-6). 판 진행과 무관한 통계라 실패는 삼킨다(recordGame 과 같은 규칙).
  private async recordStart(now: number): Promise<void> {
    const row = this.room ? buildPlayRow(this.room, now) : null;
    if (row !== null) await this.logQuietly((db) => insertPlay(db, row));
  }

  private async recordFinish(state: RoomState, status: "ended" | "abandoned", players: readonly string[]): Promise<void> {
    const id = state.gameId;
    if (id !== undefined) await this.logQuietly((db) => finishPlay(db, id, status, Date.now(), playLeftCount(state), players));
  }

  // 한 사람이 몇 판을 했는지 세는 값(결정 0139). 방 상태와 다른 키에 두어 어떤 view·프레임에도 실리지 않고, 방이 지워질 때 함께 지워진다.
  private async rememberPlayer(playerId: string, player: string | undefined): Promise<void> {
    if (player !== undefined) await this.ctx.storage.put(playerKeyOf(playerId), player);
  }

  /** 이 판에 앉았던 사람(도중에 나간 사람 포함, 쉬는 사람 제외)의 값. */
  private async playersOf(state: RoomState): Promise<string[]> {
    const got = await this.ctx.storage.get<string>(state.players.filter((p) => !isBot(p)).map((p) => playerKeyOf(p.id)));
    return [...got.values()];
  }

  /** 화면 오류 신고(1-5·1-6): 지금 판의 오류 수만 하나 올린다. 방 상태는 건드리지 않는다. */
  async fault(): Promise<void> {
    const id = this.room?.gameId;
    if (id !== undefined) await this.logQuietly((db) => countFault(db, id));
  }

  private async logQuietly(write: (db: D1Database) => Promise<void>): Promise<boolean> {
    const db: D1Database | undefined = this.env.DB;
    if (db === undefined) return false;
    try {
      await write(db);
      return true;
    } catch {
      console.error("d1 write failed");
      return false;
    }
  }

  // 판 기록(D-16, 결정 0089-16·21): ended 로 들어서는 전환에서만 한 번 D1 games 에 한 줄을 남긴다.
  // 행 만들기는 동기 함수라 전환 사이에 다른 일이 끼어들지 않는다. 바인딩이 없거나(옛 배포) 행을 못 만드는 판(keyword 없는 옛 판)은 null 이다.
  // ended 를 거치지 않고 만료된 판은 기록하지 않는다.
  private gameRowFor(prev: RoomState): GameRow | null {
    const room = this.room;
    if (!room || prev.phase === "ended" || room.phase !== "ended") return null;
    if (this.env.DB === undefined) return null;
    return buildGameRow(room, Date.now());
  }

  // 삽입은 afterTransition 끝에서 기다린다(WR-04, waitUntil 이 DO 종료 뒤 D1 요청을 살리는지 확인되지 않았다). 실패는 삼킨다:
  // 결과는 이미 저장·방송·알람 재설정까지 끝난 뒤이고, 로그에는 고정 문구 한 줄뿐이다(T-23-38·39). 이 함수는 던지지 않는다.
  private async recordGame(row: GameRow | null): Promise<void> {
    const db: D1Database | undefined = this.env.DB;
    if (db === undefined || row === null) return;
    try {
      await insertGame(db, row);
    } catch {
      console.error("game log failed");
    }
  }

  // 이번 전환에서 산 사람 → 탈락이 된 사람의 seat 들(seat 오름차순).
  private diedSeats(prev: RoomState): number[] {
    const room = this.room;
    if (!room) return [];
    return room.players
      // 판을 떠난 사람(gone)은 죽은 것이 아니다 — 유언 카드도 분필도 만들지 않는다(결정 0130).
      .filter((p) => !isAlive(p) && p.gone !== true && prev.players.some((q) => q.id === p.id && isAlive(q)))
      .map((p) => p.seat)
      .sort((a, b) => a - b);
  }

  // 그 밤의 피해자(morning.eliminated)가 이번 전환에서 탈락했으면 그 seat, 아니면 undefined.
  private nightVictimNow(prev: RoomState): number | undefined {
    const victim = this.room?.morning?.eliminated;
    return victim !== undefined && this.diedSeats(prev).includes(victim) ? victim : undefined;
  }

  // 암살 현장 분필(MORN-01, 결정 0061-14): 그 밤 피해자의 home 좌표(같은 일차 기억), 없으면 현재 구간 끝점(fail-safe). 처형에는 분필이 없다.
  // 저장·방송 전에 채우므로 같은 전환의 모든 view 가 같은 값을 싣는다. 구출·무효 밤에는 피해자가 없어 아무것도 하지 않는다(결정 0044-22).
  private fillChalk(prev: RoomState): void {
    const room = this.room;
    if (!room) return;
    const seat = this.nightVictimNow(prev);
    if (seat === undefined) return;
    const victim = room.players.find((p) => p.seat === seat);
    if (!victim) return;
    const home = this.world.home;
    const memo = home !== undefined && home.day === room.day && Object.prototype.hasOwnProperty.call(home.pos, victim.id) ? home.pos[victim.id] : undefined;
    const seg = Object.prototype.hasOwnProperty.call(this.world.segs, victim.id) ? this.world.segs[victim.id] : undefined;
    const end = memo ?? (seg !== undefined && seg.p.length >= 2 ? ([seg.p[seg.p.length - 2]!, seg.p[seg.p.length - 1]!] as const) : undefined);
    if (end === undefined) return;
    this.room = { ...room, chalk: { x: end[0], z: end[1] } };
  }

  // 사망 카드(결정 0130-6): 밤에 습격당한 사람의 유언(will)과 그 사람에게 남긴 쪽지(note)만 아침에 올린다.
  // 처형된 사람은 최후 변론이 마지막 말이라 카드가 없고, 자리를 비워 나간 사람도 없다. 카드는 서버가 한 번만 만들고 작성자 정보는 없다(seat = 피해자).
  private async emitDeathCards(prev: RoomState, now: number): Promise<void> {
    const room = this.room;
    if (!room) return;
    const night = this.nightVictimNow(prev);
    if (night === undefined) return;
    const will = room.players.find((p) => p.seat === night)?.will;
    if (will !== undefined && will !== "") await this.appendCard(night, will, "will", now);
    if (room.nightNote !== undefined && room.nightNote !== "") await this.appendCard(night, room.nightNote, "note", now);
  }

  // 카드 한 줄: applyChat 본체와 같은 모양(받는 사람·마스크 한 번 → 보관 → 저장 → 전송)이되 도배·문장 검사는 부르지 않는다(사람이 보낸 줄이 아니다).
  private async appendCard(seat: number, text: string, k: "will" | "note", now: number): Promise<void> {
    const room = this.room;
    if (!room) return;
    const ids = audience(room, { k: "chat", ch: "all" });
    if (ids.size === 0) return;
    const r = seatMask(room.players, ids);
    const appended = appendLine(this.chatLog, { ch: "all", seat, text, at: now, n: room.day ?? 0, r, k });
    this.chatLog = appended.log;
    await this.ctx.storage.put(chatKey(appended.record.g), appended.record);
    if (appended.evicted.length > 0) await this.deleteChatKeys(appended.evicted.map(chatKey));
    this.deliver(ids, { t: "chat", ...toWire(appended.record) });
  }

  // 그날 첫 투표 단계에서 암살 현장으로 기록할 의자 좌표를 기억한다.
  private captureHomeNow(): boolean {
    const room = this.room;
    if (!room || room.day === undefined) return false;
    if (!MAP_PHASES.has(room.phase) || room.phase === "dayAnnounce" || room.phase === "discussion") return false;
    const next = captureHome(
      this.world,
      room.players.map((p) => p.id),
      room.day,
    );
    if (next === this.world) return false;
    this.world = next;
    return true;
  }

  // 의자는 그대로 두고 보는 사람마다 지금 받을 수 있는 참가자의 위치만 보낸다.
  private syncPositions(now: number, refreshViewerPositions = false): void {
    if (refreshViewerPositions) this.snapEachViewer(now);
    else this.snapNewGhosts(now);
  }

  // 보는 사람 한 명씩 worldVisibleTo 로 거른 snap 을 보낸다(밤·아침·알람 따라잡기가 함께 쓴다). 탈락자는 ghostSnapped 에 올려 같은 snap 을 두 번 받지 않게 한다.
  private snapEachViewer(now: number): void {
    const room = this.room;
    if (!room) return;
    for (const viewer of room.players) {
      const frame = this.snapFrameFor(viewer, now);
      if (frame === null) continue;
      if (!isAlive(viewer)) this.ghostSnapped.add(viewer.id);
      this.deliver(new Set([viewer.id]), frame);
    }
  }

  // 보는 사람 한 명에게 갈 지금 위치 프레임 한 곳: worldVisibleTo 로 거른 snapFrame.
  // 보낼 좌석이 없는 단계(ended 등)는 null — 보내지 않는다. handleHello·snapEachViewer·snapNewGhosts 가 모두 이 함수를 쓴다.
  private snapFrameFor(viewer: Player, now: number): Extract<WorldFrame, { k: "snap" }> | null {
    const room = this.room;
    if (!room) return null;
    const visible = worldVisibleTo(room, viewer.id);
    if (visible.size === 0) return null;
    return snapFrame(
      this.world,
      room.players.filter((q) => visible.has(q.id)),
      now,
    );
  }

  // 착석 구간과 의자를 서버에서 정한다. 저장에서 복구한 한 번은 같은 키라도 실제 위치를 맞춘다.
  private syncLayout(now: number, broadcast = true): boolean {
    const room = this.room;
    if (!room) return false;
    const key = layoutKey(room);
    if (key === null) return false;
    if (key === this.world.lay?.key && !this.restoredBarLayout) return false;
    this.restoredBarLayout = false;
    const layout = layoutFor(room, this.world, now);
    if (layout === null || (layout.moves.length === 0 && key === this.world.lay?.key)) return false;
    const map = this.mapDef();
    const assigning = room.phase === "assigning";
    for (const m of layout.moves) {
      const cur = Object.prototype.hasOwnProperty.call(this.world.segs, m.playerId) ? this.world.segs[m.playerId] : undefined;
      if (!cur) continue;
      // 넘기기나 예전 방 복원으로 역할 화면에 먼저 도달했으면 남은 걸음을 마친 자리를 사용한다.
      const seg = assigning ? openingSeatSegment(cur, m.dest, now, map, room.phaseEndsAt ?? now)
        : restSegment(m.dest.x, m.dest.z, now);
      this.world = forceSegment(this.world, m.playerId, seg);
    }
    this.world = { ...this.world, lay: { key: layout.key, slots: layout.slots } };
    if (broadcast && layout.moves.length > 0) this.snapEachViewer(now);
    // 방송을 미룬 호출자는 바뀐 위치를 즉시 저장한다.
    if (broadcast) this.markWorldDirty();
    return layout.moves.length > 0;
  }

  // 방금 탈락한 사람(처형·아침)에게만 모두의 위치 snap 을 보낸다 — 그 전까지 받지 못한 다른 유령의 위치를 맞춘다(GHOST-01).
  // 산 사람의 폰에는 가지 않는다: deliver 는 그 사람 한 명의 소켓에만 보내고, 보낼 좌석은 worldVisibleTo(= 유령에게는 전원)로 정한다.
  // 이미 보낸 사람은 건너뛴다(ghostSnapped). 지도 단계 밖(ended 등)은 보낼 좌석이 없어 아무것도 보내지 않고 기록도 하지 않는다.
  private snapNewGhosts(now: number): void {
    const room = this.room;
    if (!room) return;
    for (const p of room.players) {
      if (isAlive(p) || this.ghostSnapped.has(p.id)) continue;
      const frame = this.snapFrameFor(p, now);
      if (frame === null) continue;
      this.ghostSnapped.add(p.id);
      this.deliver(new Set([p.id]), frame);
    }
  }

  // 알람은 DO 당 하나라 단계 마감·방 만료·다음 봇 행동 중 가장 이른 시각을 여기서만 설정한다.
  // 단계가 바뀌는 모든 경로(advance·start·testSkip·testReset·leave)가 이 함수를 지나므로 봇 계획도 여기서 지금 단계에 맞춘다(결정 0024).
  // 봇이 없는 방은 syncBotPlan 이 같은 객체를 돌려주고 botWakeAt 이 null 이라 알람이 예전과 같다.
  private async reschedule(): Promise<void> {
    if (!this.room) return;
    const synced = syncBotPlan(this.room, Date.now(), cryptoRandInt);
    if (synced !== this.room) {
      this.room = synced;
      await this.ctx.storage.put("room", this.room);
    }
    const botAt = botWakeAt(this.room);
    // 봇 배회(로비·사람 연결·봇 있음일 때만)도 같은 알람 하나에 합친다 — 사람이 없으면 걸지 않아 버려진 테스트 방이 깨어나지 않는다(가정 A2).
    this.syncWanderPlan(Date.now());
    const wanderAt = this.wanderActive() ? nextWanderAt(this.world, this.wanderBots().map((b) => b.id)) : null;
    const wake = Math.min(nextWakeAt(this.room), ...this.heartbeats().map(({ at }) => at + STALE_MS));
    await this.ctx.storage.setAlarm(Math.min(wake, botAt ?? Number.POSITIVE_INFINITY, wanderAt ?? Number.POSITIVE_INFINITY));
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, _wasClean: boolean): Promise<void> {
    try {
      await this.handleDisconnect(ws);
    } finally {
      // 위생 수정(06-23): 받은 close 를 맞받아 쳐 소켓을 정리한다. 배포에서의 효과는 배포 없이 검증할 수 없다(진단: reconnect-banner-deployed).
      // 예약 코드 1005·1006 은 보낼 수 없다. 이미 닫힌 소켓·보낼 수 없는 코드는 던지므로 무시한다(알람·연결 끊김 처리를 막지 않는다).
      if (code !== 1005 && code !== 1006) {
        try {
          ws.close(code, reason);
        } catch {
          /* 이미 닫힌 소켓 또는 보낼 수 없는 코드 — 무시 */
        }
      }
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleDisconnect(ws);
  }

  async alarm(): Promise<void> {
    try {
      // 디바운스 중이던 위치는 알람이 깨어나는 즉시 저장한다(배포·퇴거 직전의 마지막 탭을 지킨다).
      if (this.worldFlushTimer !== null) await this.flushWorld();
      await this.advance(Date.now());
      await this.runDueBots(Date.now());
      this.runBotWander(Date.now());
      await this.reschedule();
    } catch (err) {
      // 토큰 없는 짧은 로그만 남기고, 예외로 재시도 한도가 소진되어 알람이 멈추지 않게 1초 뒤 다시 건다.
      console.error("room alarm failed", err instanceof Error ? err.name : "unknown");
      await this.ctx.storage.setAlarm(Date.now() + 1000);
    }
  }

  private async handleHello(ws: WebSocket, token: string): Promise<void> {
    const room = this.room;
    if (!room) {
      ws.close(CLOSE_CODES.REMOVED, "room_closed");
      return;
    }
    if (ws.deserializeAttachment()) {
      // 이미 hello 를 마친 소켓의 두 번째 hello 는 받지 않는다.
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    // 참가자(players)와 쉬는 사람(bench)을 따로 찾는다(T-11-30) — 쉬는 사람의 토큰은 참가자 행에 붙지 않는다.
    const found = findAnyByToken(room, token);
    const player = found?.player;
    // 결과 단계에서 나간 사람(left)의 토큰은 더는 들어올 수 없다(D-14) — 지워진 사람과 같은 모습으로 닫는다.
    if (!found || !player || player.left === true) {
      ws.close(CLOSE_CODES.REMOVED, "invalid_token");
      return;
    }
    if (found.bench) {
      await this.helloResting(ws, room, player.id);
      return;
    }

    // 옛 경로를 복원한 바는 새 소켓을 붙이기 전에 현재 단계의 자리를 맞춘다.
    // 입장하는 소켓에는 보정 이동 방송 대신 아래 순서대로 state → snap 을 보낸다.
    this.syncLayout(Date.now());

    // 연결된 사람이 돌아오면 배회와 현재 단계 행동의 알람을 다시 건다.
    const wasIdle = !room.players.some((p) => !isBot(p) && p.connected);
    const connId = crypto.randomUUID();
    // 같은 사람의 이전 소켓은 새 연결이 대체한다. 낡은 소켓의 닫힘은 connId 가 달라 새 연결을 덮지 않는다.
    for (const other of this.ctx.getWebSockets()) {
      const att = other.deserializeAttachment() as SocketAttachment | null;
      if (att && att.playerId === player.id) {
        try {
          other.close(CLOSE_CODES.REPLACED, "replaced");
        } catch {
          // 이미 닫힌 소켓은 무시한다.
        }
      }
    }
    const attachment: SocketAttachment = { playerId: player.id, connId };
    ws.serializeAttachment(attachment);
    // 후보가 다시 연결되는 순간 방장이 이미 유예 넘게 끊겨 있었다면 그 자리에서 넘어간다(D-17). 첫 state 부터 새 방장이 실린다.
    const attached = attachConnection(room, player.id, connId);
    this.room = resolveHost(attached, Date.now());
    await this.persistAndBroadcast();
    // state 다음에 이 소켓에만 지금 위치를 보낸다 — 보는 사람별로 거른다(결정 0060-8, T-08-11): 로비·assigning·roleReveal 은 모두,
    // 지도 단계는 산 사람이면 산 사람만·유령이면 모두(worldVisibleTo). 보낼 좌석이 없는 단계(ended 등)는 snap 을 보내지 않는다.
    // 클라이언트 epoch 가 첫 state 에서 오르는 규약(WR-03)과 맞는 순서다.
    const helloFrame = this.snapFrameFor(player, Date.now());
    if (helloFrame !== null) this.sendTo(ws, helloFrame);
    // 그다음 이 소켓에만 보관 줄을 한 프레임으로 돌려준다 — 줄이 없어도 빈 배열로 보낸다(D2, 결정 0058-3).
    // 결과에서도 보낼 때 저장한 마스크로만 거른다(결정 0058-2).
    this.sendTo(ws, { t: "chatLog", lines: replayFor(this.chatLog, player.seat) });
    // 첫 접속이면 만료가 늘었으니 알람도 따라 옮긴다.
    if (this.room.expiresAt !== room.expiresAt || this.room.hostId !== room.hostId || wasIdle) await this.reschedule();
  }

  // 쉬는 사람의 hello(11-08, 결정 D-13, 누설 L38): bench 행에 붙이고 저장하되 방송하지 않는다(다른 사람의 view 는 바뀌지 않는다).
  // 이 소켓에는 쉬는 사람 전용 state 한 개만 보낸다.
  private async helloResting(ws: WebSocket, room: RoomState, playerId: string): Promise<void> {
    const connId = crypto.randomUUID();
    for (const other of this.ctx.getWebSockets()) {
      const att = other.deserializeAttachment() as SocketAttachment | null;
      if (att && att.playerId === playerId) {
        try {
          other.close(CLOSE_CODES.REPLACED, "replaced");
        } catch {
          // 이미 닫힌 소켓은 무시한다.
        }
      }
    }
    ws.serializeAttachment({ playerId, connId } satisfies SocketAttachment);
    this.room = attachBenchConnection(room, playerId, connId);
    await this.ctx.storage.put("room", this.room);
    this.sendTo(ws, { t: "state", view: buildView(this.room, playerId, Date.now()) });
    await this.reschedule();
  }

  private async handleDisconnect(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att || !this.room) return;
    // 쉬는 사람의 끊김(11-08): bench 행만 바꾸고 저장한다 — 다른 소켓에 state 를 보내지 않는다. 정리 시계를 위해 알람을 맞춘다.
    if (isResting(this.room, att.playerId)) {
      const detached = detachBenchConnection(this.room, att.playerId, att.connId, Date.now());
      if (detached !== this.room) {
        this.room = detached;
        await this.ctx.storage.put("room", this.room);
        await this.reschedule();
      }
      return;
    }
    // 방에 없거나 최신 연결이 아닌(교체된 낡은) 소켓의 닫힘은 아무것도 바꾸지 않는다.
    const current = this.room.players.find((p) => p.id === att.playerId);
    if (!current || current.connId !== att.connId) return;
    const now = Date.now();
    this.room = detachConnection(this.room, att.playerId, att.connId, now);
    await this.persistAndBroadcast();
    // 방장이 끊겼거나 대기실이면 알람이 필요하다(이양·정리 마감, D-17·D-18) — 항상 맞춘다.
    await this.reschedule();
    // 연결된 사람이 한 명도 남지 않으면 DO 가 곧 내려갈 수 있으니 대기 중이던 위치를 지금 저장한다(봇은 사람이 아니다).
    if (this.room.players.every((p) => isBot(p) || !p.connected)) {
      await this.flushWorld();
    }
  }

  // 변경은 항상 저장이 끝난 뒤에 방송한다.
  private async persistAndBroadcast(opts?: { includeBench?: true }): Promise<void> {
    if (!this.room) return;
    await this.ctx.storage.put("room", this.room);
    this.broadcast(opts?.includeBench === true);
  }

  // 연결마다 그 사람의 뷰를 따로 만든다. 첨부가 없거나 방에 없는 playerId 는 건너뛴다.
  // 쉬는 사람(bench)은 참가자가 아니라 건너뛴다(11-08, L38) — 다시 하기가 시작되는 그 한 번만 includeBench 로 쉬는 사람 전용 view 를 받는다.
  private broadcast(includeBench = false): void {
    const room = this.room;
    if (!room) return;
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att) continue;
      if (!room.players.some((p) => p.id === att.playerId) && !(includeBench && isResting(room, att.playerId))) continue;
      this.sendTo(ws, { t: "state", view: buildView(room, att.playerId, now) });
    }
  }

  // 밤 행동 뒤 state 는 행위자 쪽과 관전자에게만 — 전원 방송은 행동 타이밍을 흘린다(RESEARCH Pitfall 1).
  // broadcast 와 같은 소켓 순회에서 첨부 playerId 가 ids 에 있는 소켓에만 그 사람의 뷰를 보낸다.
  private sendViewTo(ids: Iterable<string>): void {
    const room = this.room;
    if (!room) return;
    const allowed = new Set(ids);
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att || !allowed.has(att.playerId) || !room.players.some((p) => p.id === att.playerId)) continue;
      this.sendTo(ws, { t: "state", view: buildView(room, att.playerId, now) });
    }
  }

  /**
   * 이벤트 프레임의 유일한 전송 길. 받는 사람은 audience 가 정한다. 화면에서 거르는 방식으로 대신하지 않는다(결정 0002·0021).
   * 첨부 playerId 가 ids 에 든 소켓에만 보낸다 — hello 전 소켓(첨부 없음)과 방에 없는 사람의 소켓은 받지 않는다.
   */
  private deliver(ids: ReadonlySet<string>, msg: ServerMessage): void {
    const room = this.room;
    if (!room) return;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att || !ids.has(att.playerId) || !room.players.some((p) => p.id === att.playerId)) continue;
      this.sendTo(ws, msg);
    }
  }

  // 입력 중(07-10, CHAT-04): 신원은 소켓 첨부 playerId 뿐이고 채널은 서버가 보낸 사람의 상태로 정한다(결정 0002). 거절은 오류 프레임 없이 조용히 버린다.
  //  - 단계 키(pk)가 서버 단계 키와 다르면 버린다 — 지금 단계의 채널로 다시 분류하지 않는다(밤의 마피아 신호가 아침 직전 넓은 채널로 새는 길을 닫는다, T-07-20).
  //  - 채널이 없으면(밤의 산 비마피아·CHAT_PHASES 밖) 버린다. 켜짐은 사람당 1.5초에 한 번, 꺼짐은 켜져 있을 때만 중계한다(typingRelay).
  //  - 받는 사람은 audience 가 정한 같은 채널에서 보낸 사람을 뺀 집합이다(내 화면은 즉시 켠다, A3). 계산한 그 자리에서 바로 보낸다(await 없음).
  private handleTyping(ws: WebSocket, on: boolean, pk: string): void {
    const att = this.attachmentOf(ws);
    const room = this.room;
    if (!att || !room) return;
    if (pk !== phaseKey({ phase: room.phase, day: room.day, round: roundOf(room) })) return;
    this.relayTyping(att.playerId, on);
  }

  // 입력 중 중계 본체(09-24): 사람의 typing 메시지(handleTyping)와 서버 봇의 typing 행동이 같은 길을 지난다.
  // 채널·간격 제한·받는 사람(audience)을 사람과 똑같이 정한다 — 밤 마피아의 입력 중은 산 마피아·유령 소켓에만 가고 산 시민 편은 받는 사람에 없다(이미 채팅이 보이는 채널에만 간다).
  private relayTyping(playerId: string, on: boolean): void {
    const room = this.room;
    if (!room) return;
    const ch = channelOf(room, playerId);
    if (ch === null) return;
    const me = room.players.find((p) => p.id === playerId);
    if (!me) return;
    const decided = typingRelay(this.typingRelays.get(playerId), on, Date.now());
    this.typingRelays.set(playerId, decided.next);
    if (!decided.relay) return;
    const others = new Set(audience(room, { k: "typing", ch }));
    others.delete(playerId);
    this.deliver(others, { t: "typing", seat: me.seat, on });
  }

  // 동작(10-01, 결정 D-12·D-19): 신원은 소켓 첨부 playerId 뿐이고 채널은 서버가 보낸 사람 상태로 정한다(channelOf). 버림에는 어떤 프레임도 없다 —
  // 오류·chatReject·state 재전송은 단계/역할을 묻는 오라클이 되기 때문이다(L30). 동작은 사건이라 state·chatLog·저장소에 남지 않고 재접속 때 재생되지 않는다(L28).
  //  - pk 가 서버 단계 키와 다르면 버린다 — 지금 단계의 채널로 다시 분류하지 않는다(T-10-02).
  //  - 받는 사람은 audience(emote) 가 정한다(보낸 사람 포함). 계산한 그 자리에서 바로 보낸다(await 없음).
  //  - 서버 봇은 동작을 하지 않는다(O-7) — 이 처리기는 handleEmote 하나만 부른다.
  private handleEmote(ws: WebSocket, id: EmoteId, pk: string): void {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) return;
    this.applyEmote(att.playerId, id, pk, Date.now());
  }

  private applyEmote(playerId: string, id: EmoteId, pk: string, now: number): void {
    const room = this.room;
    if (!room) return;
    if (pk !== phaseKey({ phase: room.phase, day: room.day, round: roundOf(room) })) return;
    const ch = channelOf(room, playerId);
    if (ch === null) return;
    const me = room.players.find((p) => p.id === playerId);
    if (!me) return;
    // 걷는 중이면 버린다(D-10): 구간이 있고 아직 안 끝났을 때. 구간이 없거나 한 점이면 서 있는 것이다.
    const seg = Object.prototype.hasOwnProperty.call(this.world.segs, playerId) ? this.world.segs[playerId] : undefined;
    if (seg !== undefined && segmentEndsAt(seg) > now) return;
    const gate = emoteGate(this.emoteRates.get(playerId), id, now);
    if (!gate.ok) return;
    this.emoteRates.set(playerId, gate.next);
    this.broadcastEmote(room, ch, me.seat, id);
  }

  private broadcastEmote(room: RoomState, ch: ChatChannel, seat: number, id: EmoteId, target?: number): void {
    const ids = audience(room, { k: "emote", ch });
    // 번호는 채널별로 센다 — 받지 못한 프레임의 번호 틈이 시민 편에 새지 않게(채팅 seq 와 같은 이유, 결정 0068). 인메모리라 하이버네이션으로 비면 1 부터 다시 센다(무해).
    const n = (this.emoteSeq[ch] ?? 0) + 1;
    this.emoteSeq[ch] = n;
    this.deliver(ids, { t: "emote", seat, id, n, ...(target === undefined ? {} : { target }) });
  }

  // 자유 채팅(07-11, CHAT-01·02·03·05): 신원은 소켓 첨부 playerId 뿐이고 채널은 서버가 보낸 사람 상태로 정한다(결정 0002).
  // 거절은 보낸 소켓에만 chatReject 로 알리고, phase 거절은 이어서 최신 state 를 한 번 더 보낸다(클라이언트가 서버 단계로 돌아오게, ROADMAP 계획 메모).
  private async handleChat(ws: WebSocket, text: string, pk: string): Promise<void> {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) {
      this.sendTo(ws, { t: "error", code: "BAD_MESSAGE" });
      return;
    }
    const why = await this.applyChat(att.playerId, text, pk, Date.now());
    if (why === null) return;
    this.sendTo(ws, { t: "chatReject", why });
    if (why === "phase" && this.room) this.sendTo(ws, { t: "state", view: buildView(this.room, att.playerId, Date.now()) });
  }

  // 사람과 봇이 같은 본체를 쓴다(특권 없음, 결정 0024). 판정 순서: 단계 키 → 채널 → 정리 → D5 제한 → (받는 사람·마스크 한 번) → 보관 → 저장 → 전송.
  // 받는 사람·마스크는 이 지역 변수로만 쓴다 — 한 번 계산하고, 저장하고, 보낸다. 다시 audience 를 부르지 않는다.
  // 쓰기 뒤 전송 — output gate 가 쓰기 완료까지 전송을 붙잡는다. 받는 사람은 await 앞에서 계산한 집합 그대로다(알람이 끼어들어도 같은 집합).
  // 단계 키가 어긋나거나 채널이 없으면 더 넓은 채널로 돌리지 않고 폐기한다 — 거절 이유는 모두 phase 하나라 보낸 사람의 역할이 드러나지 않는다(T-07-24·26).
  // 본문·닉네임을 로그에 남기지 않는다(결정 0058-8).
  private async applyChat(playerId: string, text: string, pk: string, now: number): Promise<ChatRejectWhy | null> {
    const room = this.room;
    if (phaseIntroActive(room?.phaseStartsAt, now)) return "phase";
    if (!room) return "phase";
    if (pk !== phaseKey({ phase: room.phase, day: room.day, round: roundOf(room) })) return "phase";
    // 결과 단계(11-03, D-11)는 channelOf 가 아니라 여기서만 all 로 본다 — 동작·입력 중이 버려지는 규칙(channelOf null)은 건드리지 않는다.
    const ch = room.phase === "ended" ? "all" : channelOf(room, playerId);
    if (ch === null) return "phase";
    const me = room.players.find((p) => p.id === playerId);
    if (!me) return "phase";
    const clean = sanitizeChatText(text);
    if (!clean.ok) return clean.why;
    // 마지막 3인 결전의 한마디(결정 0066-5): 차례 주인이 자기 창 안에서 보낸 글만 한마디 후보다 — 30자소를 넘으면 줄을 만들지 않고 거절한다(차례 유지). 아니면 지금 경로 그대로.
    const word = acceptLastWord(room, playerId, clean.text, now);
    if (word.kind === "tooLong") return "length";
    const sent = checkChatSend(this.chatRates.get(playerId), clean.text, now);
    if (!sent.ok) return sent.why;
    this.chatRates.set(playerId, sent.next);
    const ids = audience(room, { k: "chat", ch });
    const r = seatMask(room.players, ids);
    const appended = appendLine(this.chatLog, { ch, seat: me.seat, text: clean.text, at: now, n: room.day ?? 0, r });
    this.chatLog = appended.log;
    // 줄 하나 = 키 하나. 보관 상한을 넘으면 그 채널의 가장 오래된 줄들(appendLine 이 정한 g)의 키를 묶어 지운다.
    await this.ctx.storage.put(chatKey(appended.record.g), appended.record);
    if (appended.evicted.length > 0) await this.deleteChatKeys(appended.evicted.map(chatKey));
    this.deliver(ids, { t: "chat", ...toWire(appended.record) });
    if (word.kind === "ok" && this.room) {
      // 저장 await 사이에 방이 바뀌었을 수 있어 지금 방에서 다시 판정한다 — 그 차례가 아직 열려 있을 때만 확정한다.
      const confirmed = acceptLastWord(this.room, playerId, clean.text, now);
      if (confirmed.kind === "ok") {
        this.room = confirmed.state;
        await this.persistAndBroadcast();
        await this.reschedule();
      }
    }
    return null;
  }

  // storage.delete(keys[]) 는 한 번에 128개까지다 — 나눠서 지운다(가정 A1).
  private async deleteChatKeys(keys: readonly string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += CHAT_DELETE_MAX) await this.ctx.storage.delete(keys.slice(i, i + CHAT_DELETE_MAX));
  }

  /** 보관 줄의 메모리 사본·도배 기록·입력 중 기록을 비운다(저장소 키는 deleteAll 이나 deleteChatKeys 가 이미 비웠다). */
  private dropChat(): void {
    this.chatLog = emptyChatLog();
    this.chatRates.clear();
    this.typingRelays.clear();
    this.dropEmote();
  }

  /** 동작 연타 기록·채널별 번호를 비운다(동작은 저장하지 않으므로 메모리뿐이다). */
  private dropEmote(): void {
    this.emoteRates.clear();
    this.emoteSeq = { all: 0, mafia: 0, ghost: 0 };
  }

  // ======== 로비 이동 구역(06-08): move 처리 · 전송 · 저장/복원 · 봇 배회 ========
  // 규칙 한눈에:
  //  - 전송: world 프레임은 emitWorld 한 곳으로만 나간다(이동 구간도 같은 길로 보낸다). 로비는 방 전원, 지도 단계는 움직인 사람 기준(산 사람 → 전원, 유령 → 유령만, 결정 0060-8).
  //  - 순서: 프레임을 먼저 보내고 저장은 뒤에 한다 — output gate 가 쓰기 뒤의 전송을 붙잡기 때문이다(RESEARCH R6).
  //  - 저장: 이동 뒤 2000ms 디바운스 한 번(markWorldDirty). 나가기·내보내기·로비를 떠나는 시작·마지막 사람 연결 끊김·알람에서는 즉시(flushWorld).
  //  - 키: room 키와 분리된 "world" 키. 생성자가 두 키를 한 번에 읽어 restoreWorld 로 되살린다.
  //  - 봇: 배회도 applyMove 본체를 지난다(단계·150ms 간격·경로, 특권 없음). 알람 하나에 단계 마감·만료·봇 행동과 함께 합쳐진다.
  // 신원은 소켓 첨부 playerId 뿐이고 단계·간격·경로는 서버가 정한다. 거절은 오류 프레임 없이 조용히 버린다(UI-SPEC "서버가 막은 탭에 문구 없음").
  // 형식이 틀린 move 는 스키마에서 이미 BAD_MESSAGE 로 걸러진다.
  private handleMove(ws: WebSocket, x: number, z: number): void {
    const att = this.attachmentOf(ws);
    if (!att || !this.room) return;
    this.applyMove(att.playerId, { x, z }, Date.now());
  }

  // 사람과 봇 배회가 같은 본체를 쓴다(특권 없음, 결정 0024). 방에 없는 사람·이 단계에서 못 움직이는 신분(canMove, MAP-04)·150ms 안·경로 실패는 모두 조용히 버린다.
  // 재즈 바의 자유 이동은 대기실에만 허용한다. 화면과 shared/game/movement.ts를 공유한다.
  private applyMove(playerId: string, dest: { x: number; z: number }, now: number): void {
    const room = this.room;
    if (!room) return;
    const me = room.players.find((p) => p.id === playerId);
    if (!me || !canMove(room, me)) return;
    // 무대 자리(0,0)는 변론자를 서버가 세우는 한 점이다. 공용 걷기 판정이 그 점만 예외로 받으므로(08-04) 클라이언트 입력으로는 정확히 그 목적지를 버린다 —
    // 옆 점은 막힌 칸이라 걸을 수 있는 칸 중심으로 보정되어 무대 자리가 되지 않는다.
    if (dest.x === STAGE_SPOT.x && dest.z === STAGE_SPOT.z) return;
    const map = this.mapDef();
    const result = requestMove(this.world, playerId, dest, now, map);
    if (!result.ok) return;
    this.world = result.world;
    this.emoteRates.delete(playerId); // 이동 요청이 받아들여지면 동작 기록을 지운다(D-10)
    // 전송이 먼저, 저장은 뒤(디바운스) — output gate 가 쓰기 뒤의 전송을 붙잡으므로(RESEARCH R6). 받는 사람은 움직인 사람 기준이다(emitWorld).
    this.emitWorld(moveFrame(me.seat, result.seg), me.id);
    this.markWorldDirty();
  }

  // 위치 저장: 2초 디바운스 한 번(T-06-19). 이미 타이머가 있으면 새로 걸지 않는다 — 연속 이동에도 쓰기는 2초에 한 번이다.
  private markWorldDirty(): void {
    if (this.worldFlushTimer !== null) return;
    this.worldFlushTimer = setTimeout(() => {
      void this.flushWorld().catch((err: unknown) => console.error("world flush failed", err instanceof Error ? err.name : "unknown"));
    }, WORLD_FLUSH_MS);
  }

  /** 타이머를 풀고 지금 저장한다. 방이 없으면(삭제됨) 아무것도 쓰지 않는다 — 지워진 저장소에 world 키가 되살아나지 않게. */
  private async flushWorld(): Promise<void> {
    if (this.worldFlushTimer !== null) {
      clearTimeout(this.worldFlushTimer);
      this.worldFlushTimer = null;
    }
    if (!this.room) return;
    await this.ctx.storage.put("world", compactWorld(this.world, Date.now()));
  }

  /** 방이 지워질 때: 메모리 위치를 비우고 대기 중인 저장 타이머를 푼다(저장소는 deleteAll 이 이미 비웠다). */
  private dropWorld(): void {
    if (this.worldFlushTimer !== null) {
      clearTimeout(this.worldFlushTimer);
      this.worldFlushTimer = null;
    }
    this.world = emptyWorld();
  }

  // ---- 테스트 방 봇 로비 배회(결정 0024, 가정 A2) ----
  // 조건: 로비 · 봇이 있음 · 연결된 사람이 한 명 이상(planBotSteps 선례). 일반 방에는 봇이 없어 해당 없다.
  private wanderActive(): boolean {
    const room = this.room;
    if (!room || room.phase !== "lobby") return false;
    return room.players.some(isBot) && room.players.some((p) => !isBot(p) && p.connected);
  }

  // 재즈 바의 이동 판정·입장 지점·배회가 같은 맵을 읽는다.
  private mapDef(): MapDef {
    return BAR_MAP;
  }

  private wanderBots(): { id: string; seat: number }[] {
    return (this.room?.players ?? []).filter(isBot).map((p) => ({ id: p.id, seat: p.seat }));
  }

  // 아직 계획이 없는 봇에게만 첫 배회 시각을 정한다(planWander 가 처음 보는 봇은 이동 없이 계획만 세운다). 이미 계획이 있는 봇은 건드리지 않는다.
  private syncWanderPlan(now: number): void {
    if (!this.wanderActive()) return;
    const unplanned = this.wanderBots().filter((b) => !Object.prototype.hasOwnProperty.call(this.world.wanderAt, b.id));
    if (unplanned.length === 0) return;
    const planned = planWander(this.world, unplanned, now, cryptoRandInt, this.mapDef());
    this.world = { ...this.world, wanderAt: { ...this.world.wanderAt, ...planned.world.wanderAt } };
  }

  // 때가 된 봇의 목적지를 정하고 사람과 같은 applyMove(단계·150ms 간격·경로 검사)로 적용한다. 거절은 버린다(특권 없음, T-06-20).
  private runBotWander(now: number): void {
    if (!this.wanderActive()) return;
    const planned = planWander(this.world, this.wanderBots(), now, cryptoRandInt, this.mapDef());
    this.world = planned.world;
    for (const m of planned.moves) this.applyMove(m.playerId, m.dest, now);
  }

  // 방의 사람과 world 를 맞춘다: 방에 있는데 world 에 없으면 입장 지점에 세우고, world 에 있는데 방에 없으면 지운다. 새로 선 사람의 구간을 seat 오름차순으로 돌려준다.
  private syncWorldPlayers(now: number): { seat: number; seg: Segment }[] {
    const room = this.room;
    if (!room) return [];
    const present = new Set(room.players.map((p) => p.id));
    for (const id of Object.keys(this.world.segs)) if (!present.has(id)) this.world = despawnPlayer(this.world, id);
    const spawned: { seat: number; seg: Segment }[] = [];
    for (const pl of [...room.players].sort((a, b) => a.seat - b.seat)) {
      if (Object.prototype.hasOwnProperty.call(this.world.segs, pl.id)) continue;
      this.world = spawnPlayer(this.world, pl.id, pl.seat, now, this.mapDef());
      const seg = this.world.segs[pl.id];
      if (seg) spawned.push({ seat: pl.seat, seg });
    }
    return spawned;
  }

  // world 프레임도 audience 한 길을 지난다. 로비는 방 전원, 지도 단계는 움직인 사람 기준 — 산 사람은 전원, 유령은 유령만(결정 0060-8, GHOST-01).
  // mover 가 없는 호출(로비의 입장·재시작 snap)은 지도 단계에서 빈 집합이라 fail-closed 다. mover 는 서버가 소켓 첨부의 playerId 로 넣는다(클라이언트 입력이 아니다).
  // 이벤트 프레임(world·typing·chat)은 deliver 한 길이다 — 단계를 가리지 않는 무차별 방송 길이 없어 유령 위치가 산 사람 폰으로 새지 않는다(T-06-16, T-08-01).
  private emitWorld(frame: WorldFrame, moverId?: string): void {
    const room = this.room;
    if (!room) return;
    this.deliver(audience(room, { k: "world", mover: moverId }), frame);
  }

  private sendTo(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // 닫히는 중인 소켓에는 보낼 수 없다.
    }
  }
}
