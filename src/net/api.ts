import type { ApiError, ApiErrorCode, CreateRoomResponse, JoinRoomResponse, RoomPreview } from "../../shared/protocol";
import { testFeaturesEnabled } from "../../shared/testMode";
import { deviceId } from "./device";
import { wasKicked } from "./kicked";

/** NETWORK·KICKED 는 이 기기가 정하는 실패다(서버 응답 코드가 아니다). */
export type ApiFailure = ApiErrorCode | "NETWORK" | "KICKED";
/** siteKey 는 HUMAN_CHECK 일 때만 온다: 사람 확인 창을 띄울 공개 키. */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiFailure; siteKey?: string };

const API_ERROR_CODES: readonly string[] = [
  "BAD_REQUEST",
  "NOT_FOUND",
  "ROOM_NOT_FOUND",
  "ROOM_FULL",
  "GAME_STARTED",
  "NICKNAME_INVALID",
  "NICKNAME_TAKEN",
  "CODE_EXHAUSTED",
  "TOO_MANY",
  "MAINTENANCE",
  "HUMAN_CHECK",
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
    // 문지기(플랫폼의 횟수 제한 등)가 본문 없이 돌려보낸 응답
    return { ok: false, error: res.status === 429 ? "TOO_MANY" : "NETWORK" };
  }
  if (res.ok) return { ok: true, data: data as T };
  if (!isApiError(data)) return { ok: false, error: "NETWORK" };
  return { ok: false, error: data.error, ...(typeof data.siteKey === "string" ? { siteKey: data.siteKey } : {}) };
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

const withDevice = (): { device?: string } => {
  const device = deviceId();
  return device === undefined ? {} : { device };
};

/** 테스트방 진입 경로(결정 0022). */
export function testModeFromPath(pathname: string): boolean {
  return pathname === "/test" || pathname === "/test/";
}

// testMode 는 true 일 때만 본문에 싣는다 — 일반 방 본문은 닉네임과 기기 번호(결정 0139)뿐이다.
export function createRoom(nickname: string, options: { testMode?: boolean; human?: string } = {}): Promise<ApiResult<CreateRoomResponse>> {
  return postJson<CreateRoomResponse>("/api/rooms", {
    nickname,
    ...(testFeaturesEnabled(options) ? { testMode: true } : {}),
    ...(options.human !== undefined ? { human: options.human } : {}),
    ...withDevice(),
  });
}

// 비인증 미리보기. 6자리 코드로 누구나 받는 응답이라 앉은 사람의 자리·동물만 들어 있다(이름 없음).
export function getPreview(code: string): Promise<ApiResult<RoomPreview>> {
  return getJson<RoomPreview>(`/api/rooms/${code}`);
}

export function joinRoom(code: string, nickname: string): Promise<ApiResult<JoinRoomResponse>> {
  // 내보내진 방에는 이 기기로 다시 들어가지 않는다
  if (wasKicked(code)) return Promise.resolve({ ok: false, error: "KICKED" });
  return postJson<JoinRoomResponse>(`/api/rooms/${code}/join`, { nickname, ...withDevice() });
}

/** 화면 오류가 났다고 알린다(판 기록의 오류 수). 내용은 보내지 않고 결과도 기다리지 않는다. */
export function reportFault(code: string): void {
  void fetch(`/api/rooms/${code}/fault`, { method: "POST", keepalive: true }).catch(() => undefined);
}
