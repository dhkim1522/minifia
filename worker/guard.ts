// 방에 닿기 전에 확인하는 것: 요청이 온 곳, 주소별 횟수, 점검, 사람 확인(결정 0135).
// 주소는 횟수를 세는 열쇠로만 쓰고 저장하지 않는다.

/** 같은 사람이 주소를 바꿔 가며 쓰기 쉬운 IPv6 는 앞 64비트까지만 본다. 이 PC 안의 요청은 세지 않는다(null). */
export function addressKey(ip: string | null): string | null {
  const raw = ip?.trim().toLowerCase() ?? "";
  if (raw === "" || raw === "::1" || raw.startsWith("127.") || raw.startsWith("::ffff:127.")) return null;
  if (!raw.includes(":")) return raw;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(raw);
  if (mapped) return mapped[1]!;
  const [head = "", tail] = raw.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const gap = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const full = [...left, ...Array<string>(gap).fill("0"), ...right];
  return `${full.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** 다른 사이트가 보낸 요청이면 false. Origin 이 없는 요청(주소창·시험 도구)은 막지 않는다. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

/** 한 주소가 1분 동안 보낼 수 있는 횟수를 넘었는지. 세는 쪽이 고장 나면 막지 않는다. */
export async function overLimit(limiter: RateLimit | undefined, request: Request): Promise<boolean> {
  const key = addressKey(request.headers.get("cf-connecting-ip"));
  if (key === null || !limiter) return false;
  try {
    return !(await limiter.limit({ key })).success;
  } catch {
    return false;
  }
}

/** 점검 중인지. 새 방만 막고 진행 중인 방은 끝까지 둔다. */
export function underMaintenance(env: Env): boolean {
  return (env.MAINTENANCE as string) !== "";
}

/** 사람 확인을 쓰는지: 사이트 키와 비밀 키가 모두 있을 때만 켜진다. 켜져 있으면 사이트 키를 준다. */
export function humanCheckKey(env: Env): string | null {
  const siteKey = env.TURNSTILE_SITE_KEY as string;
  return siteKey !== "" && env.TURNSTILE_SECRET ? siteKey : null;
}

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** 화면이 받아 온 확인 값이 맞는지 묻는다. 답을 못 받으면 확인되지 않은 것으로 본다. */
export async function humanVerified(env: Env, token: string): Promise<boolean> {
  try {
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token }),
    });
    const body = (await res.json()) as { success?: unknown };
    return body.success === true;
  } catch {
    return false;
  }
}
