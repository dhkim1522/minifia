// 이 기기를 구별하는 무작위 번호(결정 0139). 한 사람이 몇 판을 했는지 세는 데만 쓰고, 방을 만들거나 들어갈 때만 보낸다.
// 저장소가 막힌 환경(개인 모드 등)에서는 만들지 않는다 — 매번 새 사람으로 세지 않기 위해서다.
import { DEVICE_ID } from "../../shared/protocol";

export const DEVICE_KEY = "minifia:player";

export function deviceId(): string | undefined {
  try {
    const saved = globalThis.localStorage.getItem(DEVICE_KEY);
    if (saved !== null && DEVICE_ID.test(saved)) return saved;
    const made = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    globalThis.localStorage.setItem(DEVICE_KEY, made);
    return globalThis.localStorage.getItem(DEVICE_KEY) === made ? made : undefined;
  } catch {
    return undefined;
  }
}
