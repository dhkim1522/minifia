import type { ZodError } from "zod";
import { APP_VERSION } from "../shared/version";
import { MAX_BODY_BYTES } from "../shared/protocol";
import type { ApiError, ApiErrorCode, CreateRoomResponse, JoinRoomResponse } from "../shared/protocol";
import { testFeaturesEnabled } from "../shared/testMode";
import { isRoomCode } from "../shared/roomCode";
import { CreateRoomBodySchema, JoinRoomBodySchema } from "../shared/schemas";
import { allocateRoom } from "./allocate";
import { humanCheckKey, humanVerified, overLimit, sameOrigin, underMaintenance } from "./guard";
import { cryptoRandInt } from "./random";
import { inviteCode, withInvitePreview } from "./invite";
import { deleteOldPlayers, playerKey } from "./players";
import { deleteOldReports } from "./reports";

export { Room } from "./room";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function apiError(error: ApiErrorCode, status: number): Response {
  return json({ error }, status);
}

const WS_PATH = /^\/api\/rooms\/([^/]+)\/ws$/;
const PREVIEW_PATH = /^\/api\/rooms\/([^/]+)$/;
const JOIN_PATH = /^\/api\/rooms\/([^/]+)\/join$/;
const FAULT_PATH = /^\/api\/rooms\/([^/]+)\/fault$/;

/** 본문을 상한 안에서 읽어 JSON 으로 파싱한다. 상한 초과·JSON 아님은 null. */
async function readJsonBody(request: Request, limit = MAX_BODY_BYTES): Promise<unknown | null> {
  // 본문은 상한을 넘으면 읽지 않고 거절한다(선언된 길이), 읽은 뒤에도 바이트 수를 다시 확인한다.
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > limit) return null;
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > limit) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// 닉네임 문자열이 스키마 길이 상한을 넘은 경우만 NICKNAME_INVALID 로 돌려, 클라이언트가 이름 칸 아래에 올바른 문구를 보이게 한다.
// 그 밖의 형식 오류(타입 불일치·알 수 없는 키 등)는 BAD_REQUEST 그대로다.
function isNicknameTooBig(error: ZodError): boolean {
  return error.issues.some((i) => i.code === "too_big" && i.path.length === 1 && i.path[0] === "nickname");
}

async function handleCreateRoom(request: Request, env: Env): Promise<Response> {
  if (underMaintenance(env)) return apiError("MAINTENANCE", 503);
  const siteKey = humanCheckKey(env);
  // 사람 확인 값은 2KB 까지라 확인을 켰을 때만 본문을 더 받는다.
  const raw = await readJsonBody(request, siteKey === null ? MAX_BODY_BYTES : 4 * MAX_BODY_BYTES);
  if (raw === null) return apiError("BAD_REQUEST", 400);
  const parsed = CreateRoomBodySchema.safeParse(raw);
  if (!parsed.success) return apiError(isNicknameTooBig(parsed.error) ? "NICKNAME_INVALID" : "BAD_REQUEST", 400);
  if (siteKey !== null && !(parsed.data.human !== undefined && (await humanVerified(env, parsed.data.human)))) {
    return json({ error: "HUMAN_CHECK", siteKey } satisfies ApiError, 403);
  }

  const result = await allocateRoom(
    (code) => env.ROOM.getByName(code),
    parsed.data.nickname,
    cryptoRandInt,
    Date.now(),
    testFeaturesEnabled(parsed.data),
    await playerOf(parsed.data.device),
  );
  switch (result.kind) {
    case "created": {
      const body: CreateRoomResponse = { code: result.code, token: result.token, seat: result.seat };
      return json(body, 201);
    }
    case "nickname_invalid":
      return apiError("NICKNAME_INVALID", 400);
    case "exhausted":
      return apiError("CODE_EXHAUSTED", 503);
  }
}

async function handlePreview(code: string, env: Env): Promise<Response> {
  if (!isRoomCode(code)) return apiError("ROOM_NOT_FOUND", 404);
  const preview = await env.ROOM.getByName(code).preview(Date.now());
  if (preview === null) return apiError("ROOM_NOT_FOUND", 404);
  return json(preview);
}

/** 방에는 기기 번호를 그대로 넘기지 않고 바꾼 값만 넘긴다(결정 0139). */
const playerOf = async (device: string | undefined): Promise<string | undefined> => (device === undefined ? undefined : playerKey(device));

async function handleJoin(code: string, request: Request, env: Env): Promise<Response> {
  if (!isRoomCode(code)) return apiError("ROOM_NOT_FOUND", 404);
  const raw = await readJsonBody(request);
  if (raw === null) return apiError("BAD_REQUEST", 400);
  const parsed = JoinRoomBodySchema.safeParse(raw);
  if (!parsed.success) return apiError(isNicknameTooBig(parsed.error) ? "NICKNAME_INVALID" : "BAD_REQUEST", 400);

  const result = await env.ROOM.getByName(code).join({ nickname: parsed.data.nickname, now: Date.now(), player: await playerOf(parsed.data.device) });
  if (result.ok) {
    const body: JoinRoomResponse = { token: result.token, seat: result.seat };
    return json(body);
  }
  switch (result.error) {
    case "ROOM_NOT_FOUND":
      return apiError("ROOM_NOT_FOUND", 404);
    case "ROOM_FULL":
    case "GAME_STARTED":
    case "NICKNAME_TAKEN":
      return apiError(result.error, 409);
    case "NICKNAME_INVALID":
      return apiError("NICKNAME_INVALID", 400);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === "/api/health" && request.method === "GET") {
      return json({ ok: true, version: APP_VERSION });
    }
    // 다른 사이트의 화면이 보낸 요청은 받지 않는다(결정 0135).
    if (pathname.startsWith("/api/") && !sameOrigin(request)) return apiError("BAD_REQUEST", 403);
    if (pathname === "/api/rooms" && request.method === "POST") {
      if (await overLimit(env.CREATE_LIMIT, request)) return apiError("TOO_MANY", 429);
      return handleCreateRoom(request, env);
    }
    const join = JOIN_PATH.exec(pathname);
    if (join && request.method === "POST") {
      if (await overLimit(env.JOIN_LIMIT, request)) return apiError("TOO_MANY", 429);
      return handleJoin(join[1]!, request, env);
    }
    // 나머지 방 주소(미리보기·연결·오류 신고)는 한 묶음으로 센다.
    if (pathname.startsWith("/api/rooms/") && (await overLimit(env.ROOM_LIMIT, request))) return apiError("TOO_MANY", 429);
    // 화면 오류 신고: 본문을 읽지 않고 그 방 지금 판의 오류 수만 올린다(결정 0130).
    const fault = FAULT_PATH.exec(pathname);
    if (fault && request.method === "POST") {
      if (!isRoomCode(fault[1]!)) return apiError("ROOM_NOT_FOUND", 404);
      await env.ROOM.getByName(fault[1]!).fault();
      return json({ ok: true });
    }
    const preview = PREVIEW_PATH.exec(pathname);
    if (preview && request.method === "GET") return handlePreview(preview[1]!, env);
    const ws = WS_PATH.exec(pathname);
    if (ws && request.method === "GET") {
      const code = ws[1]!;
      if (!isRoomCode(code)) return apiError("ROOM_NOT_FOUND", 404);
      return env.ROOM.getByName(code).fetch(request);
    }
    if (pathname.startsWith("/api/")) {
      return apiError("NOT_FOUND", 404);
    }
    if (pathname.startsWith("/r/")) {
      const page = await env.ASSETS.fetch(request);
      const code = inviteCode(pathname);
      return code === null ? page : withInvitePreview(page, code);
    }
    // 그 밖은 정적 에셋이 먼저 처리한다. 여기까지 오면 에셋이 없다는 뜻이다.
    return apiError("NOT_FOUND", 404);
  },
  // 하루 한 번(wrangler.jsonc triggers): 보관 기간이 지난 신고와 판 수 기록을 지운다.
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    const now = Date.now();
    await Promise.all([deleteOldReports(env.DB, now), deleteOldPlayers(env.DB, now)]);
  },
} satisfies ExportedHandler<Env>;
