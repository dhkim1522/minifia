// 이 기기의 화면 설정(결정 0134): 움직임 줄이기, 가벼운 화질, 거친 말 가리기(0135, 처음부터 켜져 있다). 소리 크기는 audio/prefs.ts 가 따로 둔다.
// 저장소가 막혀 있어도(개인 모드) 이 탭 안에서는 고른 값이 그대로 산다. 화면에 그리는 쪽은 useDevicePrefs 로 구독한다.
import { useSyncExternalStore } from "react";
import type { StorageLike } from "./session";

export interface DevicePrefs {
  /** 켜면 기기 설정과 상관없이 움직임을 줄인다. 꺼져 있으면 기기 설정을 따른다 */
  reduceMotion: boolean;
  /** 켜면 처음부터 가벼운 화질로 그린다. 꺼져 있으면 기기가 느릴 때만 스스로 낮춘다 */
  lightGraphics: boolean;
  /** 켜면 남이 쓴 거친 말을 ○ 로 가린다 */
  softWords: boolean;
}

export const DEVICE_PREFS_KEY = "minifia:device";
const DEFAULTS: DevicePrefs = { reduceMotion: false, lightGraphics: false, softWords: true };
/** CSS 의 움직임 줄이기 규칙이 함께 보는 루트 표식(vite.config.ts 의 reducedMotionSwitch) */
const MOTION_ATTR = "data-reduced-motion";

function storage(): StorageLike | null {
  try {
    return (globalThis.localStorage as StorageLike | undefined) ?? null;
  } catch {
    return null;
  }
}

function read(): DevicePrefs {
  try {
    const v = JSON.parse(storage()?.getItem(DEVICE_PREFS_KEY) ?? "null") as Partial<DevicePrefs> | null;
    return { reduceMotion: v?.reduceMotion === true, lightGraphics: v?.lightGraphics === true, softWords: v?.softWords !== false };
  } catch {
    return DEFAULTS;
  }
}

let current: DevicePrefs | null = null;
const listeners = new Set<() => void>();

function mark(prefs: DevicePrefs): void {
  if (typeof document !== "undefined") document.documentElement.toggleAttribute(MOTION_ATTR, prefs.reduceMotion);
}

export function devicePrefs(): DevicePrefs {
  if (current === null) {
    current = read();
    mark(current);
  }
  return current;
}

export function setDevicePrefs(next: Partial<DevicePrefs>): void {
  current = { ...devicePrefs(), ...next };
  mark(current);
  try {
    storage()?.setItem(DEVICE_PREFS_KEY, JSON.stringify(current));
  } catch {
    // 저장이 막혀도 이 탭에서는 적용된다
  }
  for (const cb of [...listeners]) cb();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export const useDevicePrefs = (): DevicePrefs => useSyncExternalStore(subscribe, devicePrefs, devicePrefs);

/** 시험 전용: 메모리에 든 값을 버리고 저장소에서 다시 읽는다 */
export function resetDevicePrefsForTest(): void {
  current = null;
}
