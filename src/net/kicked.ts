// 내보내진 방을 이 기기에 적어 둔다: 같은 사람이 링크를 다시 눌러 바로 돌아오지 못하게 한다.
// 막는 힘은 이 브라우저까지다. 저장소가 막힌 환경에서는 표시하지 않는다(서버의 자리·토큰은 이미 없어졌다).
export const KICKED_KEY = "minifia:kicked";
/** 한 모임이 끝날 만큼. 지나면 같은 번호의 다른 방일 수 있어 지운다. */
export const KICKED_KEEP_MS = 3 * 60 * 60_000;

function load(now: number): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage.getItem(KICKED_KEY) ?? "{}");
    if (typeof raw !== "object" || raw === null) return {};
    return Object.fromEntries(
      Object.entries(raw).filter((entry): entry is [string, number] => typeof entry[1] === "number" && entry[1] > now && entry[1] <= now + KICKED_KEEP_MS),
    );
  } catch {
    return {};
  }
}

export function markKicked(code: string, now: number = Date.now()): void {
  try {
    globalThis.localStorage.setItem(KICKED_KEY, JSON.stringify({ ...load(now), [code]: now + KICKED_KEEP_MS }));
  } catch {
    // 저장소가 막혔으면 표시 없이 넘어간다
  }
}

export function wasKicked(code: string, now: number = Date.now()): boolean {
  return Object.hasOwn(load(now), code);
}
