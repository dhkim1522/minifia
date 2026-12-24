// 12-05: 소리 켬/끔 저장값 (D-6, LS-9, T-12-17). 이 기기의 localStorage 에만 있고 서버로 가지 않는다.
// 읽기·쓰기 모두 예외를 삼킨다(사파리 개인 모드·저장소 막힘). 없거나 깨진 값은 기본값(켜짐)이다.

export const SOUND_PREF_KEY = "minifia:sound";
export const SOUND_PREF_VERSION = 1;

export type PrefStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): PrefStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** 소리 크기 두 갈래(결정 0134). 배경음 / 그 밖의 모든 효과음, 0~1. 저장값이 없으면 1 */
export interface SoundVolumes {
  bgm: number;
  sfx: number;
}
export const FULL_VOLUMES: Readonly<SoundVolumes> = { bgm: 1, sfx: 1 };

const clampVolume = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1);

interface Stored {
  on: boolean;
  volumes: SoundVolumes;
}

function load(storage?: PrefStorage | null): Stored {
  const fallback: Stored = { on: true, volumes: { ...FULL_VOLUMES } };
  try {
    const s = storage === undefined ? defaultStorage() : storage;
    if (s === null) return fallback;
    const raw = s.getItem(SOUND_PREF_KEY);
    if (raw === null) return fallback;
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null) return fallback;
    const rec = v as { v?: unknown; on?: unknown; bgm?: unknown; sfx?: unknown };
    if (rec.v !== SOUND_PREF_VERSION) return fallback;
    return { on: typeof rec.on === "boolean" ? rec.on : true, volumes: { bgm: clampVolume(rec.bgm), sfx: clampVolume(rec.sfx) } };
  } catch {
    return fallback;
  }
}

function save({ on, volumes: { bgm, sfx } }: Stored, storage?: PrefStorage | null): void {
  try {
    const s = storage === undefined ? defaultStorage() : storage;
    if (s === null) return;
    s.setItem(SOUND_PREF_KEY, JSON.stringify({ v: SOUND_PREF_VERSION, on, ...(bgm === 1 ? {} : { bgm }), ...(sfx === 1 ? {} : { sfx }) }));
  } catch {
    // 저장소 예외는 삼킨다.
  }
}

/** 저장된 켬/끔. 아무것도 없거나 읽을 수 없으면 켜짐 */
export const loadSoundPref = (storage?: PrefStorage | null): boolean => load(storage).on;

/** 켬/끔 저장. 저장소가 막혀 있어도 예외를 내지 않는다 */
export const saveSoundPref = (on: boolean, storage?: PrefStorage | null): void => save({ ...load(storage), on }, storage);

export const loadVolumes = (storage?: PrefStorage | null): SoundVolumes => load(storage).volumes;

export const saveVolumes = (next: SoundVolumes, storage?: PrefStorage | null): void =>
  save({ ...load(storage), volumes: { bgm: clampVolume(next.bgm), sfx: clampVolume(next.sfx) } }, storage);
