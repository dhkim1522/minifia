import type { ApiError, ApiErrorCode, CreateRoomResponse, JoinRoomResponse, RoomPreview } from "../../shared/protocol";
import { testFeaturesEnabled } from "../../shared/testMode";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiErrorCode | "NETWORK" };

const API_ERROR_CODES: readonly string[] = [
  "BAD_REQUEST",
  "NOT_FOUND",
  "ROOM_NOT_FOUND",
  "ROOM_FULL",
  "GAME_STARTED",
  "NICKNAME_INVALID",
  "NICKNAME_TAKEN",
  "CODE_EXHAUSTED",
] satisfies ApiErrorCode[];

function isApiError(v: unknown): v is ApiError {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as { error?: unknown }).error === "string" &&
    API_ERROR_CODES.includes((v as { error: string }).error)
  );
}

async function request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    return { ok: false, error: "NETWORK" };
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return { ok: false, error: "NETWORK" };
  }
  if (res.ok) return { ok: true, data: data as T };
  return { ok: false, error: isApiError(data) ? data.error : "NETWORK" };
}

function postJson<T>(path: string, body: unknown): Promise<ApiResult<T>> {
  return request<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function getJson<T>(path: string): Promise<ApiResult<T>> {
  return request<T>(path, { method: "GET" });
}

/** 테스트방 진입 경로(결정 0022). */
export function testModeFromPath(pathname: string): boolean {
  return pathname === "/test" || pathname === "/test/";
}

// testMode 는 true 일 때만 본문에 싣는다 — 일반 방 본문은 nickname 하나로 그대로다.
export function createRoom(nickname: string, options: { testMode?: boolean } = {}): Promise<ApiResult<CreateRoomResponse>> {
  return postJson<CreateRoomResponse>("/api/rooms", {
    nickname,
    ...(testFeaturesEnabled(options) ? { testMode: true } : {}),
  });
}

// 비인증 미리보기. 4자리 코드로 누구나 받는 응답이고, 앉은 사람의 자리·닉네임만 들어 있다.
export function getPreview(code: string): Promise<ApiResult<RoomPreview>> {
  return getJson<RoomPreview>(`/api/rooms/${code}`);
}

export function joinRoom(code: string, nickname: string): Promise<ApiResult<JoinRoomResponse>> {
  return postJson<JoinRoomResponse>(`/api/rooms/${code}/join`, { nickname });
}

/** 화면 오류가 났다고 알린다(판 기록의 오류 수). 내용은 보내지 않고 결과도 기다리지 않는다. */
export function reportFault(code: string): void {
  void fetch(`/api/rooms/${code}/fault`, { method: "POST", keepalive: true }).catch(() => undefined);
}
