// 배포 뒤 오래된 탭 다루기(결정 0134). 판이 도는 동안에는 아무것도 묻지 않고, 쉬는 화면(첫 화면·대기실·결과)에서만 새로 고침을 권한다.
// 새로 고쳐도 입장 정보가 남아 같은 방으로 돌아온다(App 의 이어받기).
import { useEffect, useState } from "react";
import { APP_VERSION } from "../../shared/version";

/** 쉬는 화면에 머무는 동안 다시 묻는 간격 */
const RECHECK_MS = 5 * 60_000;
/** 화면이 자리 잡은 뒤에 묻는다 */
const FIRST_CHECK_MS = 3_000;
const RELOADED_KEY = "minifia:reloaded-from";

/** 서버가 이 탭과 다른 버전인가. 물어볼 수 없으면 아니라고 본다 */
export async function isStale(): Promise<boolean> {
  if (APP_VERSION === "dev") return false;
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    const body = (await res.json()) as { version?: unknown };
    return res.ok && typeof body.version === "string" && body.version !== APP_VERSION;
  } catch {
    return false;
  }
}

/** idle: 새로 고쳐도 되는 화면인가. 거짓이면 묻지도 알리지도 않는다 */
export function useAppUpdate(idle: boolean): boolean {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!idle || stale) return;
    let off = false;
    const check = (): void => {
      if (document.visibilityState === "hidden") return;
      void isStale().then((yes) => {
        if (yes && !off) setStale(true);
      });
    };
    const first = setTimeout(check, FIRST_CHECK_MS);
    const every = setInterval(check, RECHECK_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      off = true;
      clearTimeout(first);
      clearInterval(every);
      document.removeEventListener("visibilitychange", check);
    };
  }, [idle, stale]);
  return idle && stale;
}

/**
 * 나눠 받는 코드 조각(3D 장면 등)이 새 배포로 사라졌으면 한 번만 스스로 새로 고친다. 이 탭에서 같은 버전으로 두 번 새로 고치지 않는다.
 * 네트워크 문제면 그대로 두고 화면의 [다시 시도]에 맡긴다.
 */
export function recoverMissingChunks(reload: () => void = () => window.location.reload()): () => void {
  const onError = (): void => {
    void isStale().then((stale) => {
      if (!stale) return;
      try {
        if (sessionStorage.getItem(RELOADED_KEY) === APP_VERSION) return;
        sessionStorage.setItem(RELOADED_KEY, APP_VERSION);
      } catch {
        return; // 기록할 수 없으면 되풀이를 막을 수 없다
      }
      reload();
    });
  };
  window.addEventListener("vite:preloadError", onError);
  return () => window.removeEventListener("vite:preloadError", onError);
}
