// 로비 맵 런타임: rAF 한 루프가 서버 시각의 위치로 모든 캐릭터를 놓고, 카메라가 내 캐릭터를 따라가고, 렌더하고, 이름표를 투영한다.
// 내 캐릭터는 탭하자마자 서버와 같은 공용 길찾기로 예측 구간을 그리고, 내 서버 구간이 오면 그쪽으로 맞춘다(결정 0059).
// 맞출 때 뒤로 끌려가지 않게 내 캐릭터만 서버 시각 + 앞섬(서버가 탭을 늦게 받은 만큼)으로 그린다(결정 0085).
// 위치의 진실은 계속 서버 구간이다(sample() 은 서버 값 그대로). 남의 캐릭터는 예측하지 않는다.
// 그릴 구간이 바뀌면 화면 위치 차이를 SEG_BLEND_MS 에 걸쳐 줄인다.
//
// three 는 loadWorld() 의 import() 두 줄로만 끌려온다(이 파일에 three 값 import 가 없다 — 메인 번들 분리, RESEARCH 번들 측정).
// 렌더러·캐릭터 모듈은 deps.loadModules 로 바꿔 끼울 수 있다(happy-dom 테스트의 가짜, 06-14 의 시나리오 스토어).
import type { AnimalId } from "../../shared/game/animals";
import { DEFAULT_LOOK } from "../../shared/game/look";
import { BAR_ROOM_HALF, BAR_SEAT_HEIGHT, BAR_STAGE_HEIGHT, BAR_STAGE_RADIUS, snapToWalkable, UNIT } from "../../shared/game/map";
import type { Spawn } from "../../shared/game/map";
import { mapOf } from "../../shared/game/maps";
import type { MapId } from "../../shared/protocol";
import { positionAt, segmentEndsAt } from "../../shared/game/world";
import type { Segment } from "../../shared/game/world";
import { NETWORK_TEXT } from "../net/copy";
import { EXECUTION_DUST_MS } from "../game/dayView";
import { BAR_FOLLOW_SHARE, BAR_LOBBY_CAMERA, BAR_TABLE_CAMERA, BAR_WALK_CAMERA, barNameTagFoot, barSeatAt, barSeatYaw, barTableZoom, cameraScale, clampTarget, DEFAULT_CAMERA, DEFAULT_TARGET, eyeTableCamera, followStep, gatherView, lobbyTarget, NAMETAG_GAP, NAMETAG_H, NAMETAG_MAX_W, PAN_BOX, RESIZE_SETTLE_MS, stageOffsetY, TABLE_EYE_FOV, tableAim, tableEyeAt, tableFramingWidth, tableHeadPitch, tableYaw, WIDE_TABLE_CAMERA } from "./camera";
import type { Canvas, TableCamera, V3 } from "./camera";
import { figForSeat } from "./characterData";
import type { OutfitId } from "./characterData";
import { admitEmote, EMOTE_RENDER_MAX, emoteDurationMs } from "./emoteCap";
import type { PlayingEmote } from "./emoteCap";
import { createTapGate } from "./input";
import { NOTE_COLORS } from "./palette";
import { BLEND_SNAP_DIST, blendRemaining, createOwnMoves, predictSegment, stepYaw, travelYaw } from "./motion";
import { DEFAULT_BUDGET_STEP, LIGHT_BLEND_SEC, nextLadderStep } from "./renderer";
import type { CharacterHandle, NightRestSeat, WorldRenderer } from "./renderer";
import { GHOST_SPRITE, ghostFloatY, ghostTintOf, stageLiftY } from "./presence";
import { easeInOut, pinAt, pinLevel, pinLights } from "./pinPlan";
import type { SceneLook } from "./presence";
import { faceOf, reactionNow } from "./reactions";
import { shotAt, shotNow } from "./shots";
import { initialMapStatus, inputBlocked, mapStatusReducer, shouldRecreate } from "./status";
import { eyeTagsOverlap, placeTurnTag, rankTags, spaceCompactTags } from "./tagOrder";
import type { TagBox, TurnTagLayout } from "./tagOrder";
import type { MapStatusEvent, MapStatusState } from "./status";
import type { LightingPhase, RendererStatusEvent } from "./renderer";
import type { WorldStore } from "./store";
import type { EmoteId, FaceId } from "./characterData";
import type { characterKit as CharacterKitType } from "./character";
import type { createThreeRenderer as CreateThreeRendererType } from "./threeRenderer";

/** 토론에서 마지막 말의 말풍선이 떠 있는 시간(결정 0138) */
const SPEECH_MS = 2_300;
/** 말한 사람 쪽으로 다시 돌기까지의 간격. 말이 몰려도 화면이 계속 흔들리지 않는다 */
const VOICE_TURN_GAP_MS = 1_500;
/** 직접 화면을 돌리거나 사람을 고른 뒤 그 방향을 지키는 시간 */
const VOICE_TOUCH_HOLD_MS = 6_000;

export interface WorldModules {
  createThreeRenderer: typeof CreateThreeRendererType;
  characterKit: typeof CharacterKitType;
}

let modulesPromise: Promise<WorldModules> | null = null;

/**
 * 월드 모듈(렌더러 + 캐릭터)을 받는다. 이 두 import() 가 three 를 끌어오는 유일한 경로다.
 * 실패한 약속은 캐시하지 않는다 — [다시 시도]가 새로 받게 한다.
 */
export function loadWorld(): Promise<WorldModules> {
  if (modulesPromise === null) {
    const p = Promise.all([import("./threeRenderer"), import("./character")]).then(
      ([renderer, character]): WorldModules => ({ createThreeRenderer: renderer.createThreeRenderer, characterKit: character.characterKit }),
    );
    modulesPromise = p;
    p.catch(() => {
      if (modulesPromise === p) modulesPromise = null;
    });
  }
  return modulesPromise;
}

/** 방 입장 화면에서 미리 받아 둔다(06-15 가 부른다). 실패는 삼킨다 — 맵을 열 때 loadWorld 가 다시 시도한다. */
export function preloadWorld(): void {
  loadWorld().catch(() => {});
}

/** 자동 강등 판정 창(ms): 이 시간의 평균 fps 가 45 미만이면 한 단계 내린다(UI-SPEC "자동 강등") */
export const AUTO_WINDOW_MS = 10_000;
/** 이보다 긴 프레임 간격은 탭이 숨었다 돌아온 것으로 보고 평균에 넣지 않는다(ms) */
const AUTO_GAP_MS = 500;

/** 사람이 고른 가벼운 화질의 사다리 단계: 무대 위 점광원만, 먼 소품 없음 */
export const LIGHT_STEP = 4;

export interface AutoDegrade {
  /** 한 프레임의 간격(ms)을 알린다 */
  frame(deltaMs: number): void;
  /** 지금 사다리 단계 */
  step(): number;
  /** 사람이 고른 가벼운 화질(결정 0134). 켜면 LIGHT_STEP 까지 내리고, 끄면 스스로 정한 단계로 돌아간다 */
  setLight(on: boolean): void;
}

/**
 * 제품 런타임의 자동 강등. 10초 평균이 45fps 미만이면 사다리 1~3단계를 한 단계씩 내리고 되돌리지 않는다(안내 문구 없음).
 * 4단계 이상은 사람이 결정한다(nextLadderStep). 꺼져 있으면(성능 스파이크 측정 중) 아무것도 하지 않는다.
 * 창은 판정마다 비운다 — 내린 직후 10초는 새 단계의 값으로만 잰다.
 */
export function createAutoDegrade(o: { enabled: boolean; step: number; light?: boolean; setBudget(step: number): void; onStep?(step: number): void }): AutoDegrade {
  let step = o.step;
  let light = o.light === true;
  const shown = (): number => (light ? Math.max(step, LIGHT_STEP) : step);
  let sum = 0;
  let count = 0;
  return {
    frame(deltaMs) {
      if (light || !o.enabled || !(deltaMs > 0) || deltaMs > AUTO_GAP_MS) return;
      sum += deltaMs;
      count += 1;
      if (sum < AUTO_WINDOW_MS) return;
      const next = nextLadderStep(step, count / (sum / 1000));
      sum = 0;
      count = 0;
      if (next !== step) {
        step = next;
        o.setBudget(step);
        o.onStep?.(step);
      }
    },
    step: shown,
    setLight(on) {
      if (on === light) return;
      light = on;
      sum = 0;
      count = 0;
      o.setBudget(shown());
    },
  };
}

export const WALK_CUE_KEY = "mf-hint-walk";
/** 새 사람 등장 연출 길이(ms) = dur-med */
export const ENTER_MS = 420;
/** 나간 사람 퇴장 연출 길이(ms) = dur-fast */
export const EXIT_MS = 180;
/** 로비를 떠날 때 맵을 night-900 으로 덮는 시간(ms) = dur-med. WorldStage 의 가림막과 RoomScreen 의 단계 전환 지연이 같은 값을 쓴다 */
export const EXIT_CURTAIN_MS = 420;
/** 프레임 오류 로그 최소 간격(ms) — 매 프레임 던져도 콘솔을 채우지 않는다 */
const FRAME_ERROR_LOG_MS = 1000;
/** 탭 뒤 이 시간 안에 내 서버 구간이 없으면 응답 없음 */
export const MOVE_ACK_TIMEOUT_MS = 1500;

/** 링 맥박 주기(ms) = dur-pulse */
const PULSE_MS = 1100;
/** 맥박 최대 배율 */
const PULSE_MAX = 1.15;
/** 링이 보정된 지점으로 미끄러지는 시간·도착 뒤 사라지는 시간(ms) = dur-fast */
const RING_MS = 180;
/** 손짓 링: 맵이 열린 뒤 보이기까지(ms)·맥박 횟수·모션 줄이기 고정 시간(ms)·내 앞 거리(월드 단위) */
const CUE_DELAY_MS = 600;
const CUE_PULSES = 3;
const CUE_REDUCED_MS = 2500;
const CUE_AHEAD = 2;
/** 소실·재생성 중 상태기계에 시각을 알리는 간격(ms) — 3초 재생성·5초 포기를 판정한다 */
const TICK_MS = 1000;
/** 크기 변화를 다시 재기 전 기다리는 시간(ms) */
const RESIZE_DEBOUNCE_MS = 150;
/** 한 프레임 dt 상한(초) — 탭이 숨었다 돌아와도 걸음 계산이 튀지 않게 */
const MAX_DT = 0.05;
/** 이동으로 보는 한 프레임 위치 변화(월드 단위) */
const MOVE_EPS = 1e-6;
/** 등장 시작 크기·낙하 높이(월드 단위) */
const ENTER_SCALE = 0.6;
const ENTER_LIFT = 0.4;
/** 고정 카메라로 옮기는 시간·확대 전환 시간(ms) = dur-slow */
const CAM_SLOW_MS = 800;
/** 분필 윤곽이 다 그려진 불투명도(블록아웃 값, bar.ts CHALK_OPACITY 와 같다) */
const CHALK_FULL = 0.85;
/** 분필이 그려지는 시간(ms) = dur-slow */
const CHALK_DRAW_MS = 800;

/** 동작을 재생할 수 있는 캐릭터 핸들(06-11 WorldCharacter). 테스트의 가짜 캐릭터에는 playEmote 가 없을 수 있다 */
export type PlayableCharacter = CharacterHandle & { playEmote?(id: EmoteId, opts?: { reduced?: boolean }): void; stopEmote?(): void; prewarm?(face?: FaceId): void; setFace?(id: FaceId): void };

/**
 * 밤 행동 선택의 발밑 고리 종류와 색. 값은 tokens.css 의 crimson-500·seat-1·seat-3 (승인 Ghost 보드 값, 9페이즈가 정식 토큰으로 정한다).
 * 산 사람 화면에는 고리가 없다(15페이즈 D-05) — mafia·police·doctor 는 유령 화면의 spectate 고리만 쓴다.
 */
export type RingKind = "mafia" | "police" | "doctor" | "turn";
// turn = 마지막 3인에서 지금 차례인 사람의 고리(09.1-07, UI-SPEC A-1). 색은 토큰 gray-100. 밤 고리와 같은 발밑 고리 메시를 쓰고 새 모델은 만들지 않는다.
export const RING_COLORS: Readonly<Record<RingKind, string>> = { mafia: "#c8102e", police: "#7a8fb8", doctor: "#6fa59a", turn: "#e6e8ee" };
/** RingKind → 이름표 속성 값(data-ring-kind) */
export function ringKindAttr(kind: RingKind): string {
  return kind;
}
/** 이름표 속성 값 → 고리 색. 모르는 값이면 null */
function ringColorOfAttr(attr: string | null): string | null {
  if (attr === null) return null;
  const kind: RingKind | undefined = (["mafia", "police", "doctor", "turn"] as const).find((k) => k === attr);
  return kind === undefined ? null : RING_COLORS[kind];
}

export interface WorldRuntimeDeps {
  host: HTMLElement;
  tagLayer: HTMLElement;
  store: WorldStore;
  serverNow(): number;
  mySeat(): number;
  players(): readonly { seat: number; nickname: string; connected: boolean; look?: string; animal?: AnimalId }[];
  reducedMotion(): boolean;
  suspectTargets?(): ReadonlySet<number> | undefined;
  spectatorRing?(seat: number): RingKind | undefined;
  /** 스테이지 사각형의 위·아래 끝(px, 캔버스 위 끝 기준) */
  stageRect(): { top: number; bottom: number };
  getTurnTagLayout?(): TurnTagLayout | undefined;
  onStatus(s: MapStatusState): void;
  onNotice(text: string): void;
  allowSoftware: boolean;
  budgetStep?: number;
  /** 사람이 고른 가벼운 화질로 시작할지. 뒤에 바뀌면 setLightGraphics */
  lightGraphics?: boolean;
  /** 스스로 내린 사다리 단계 — 다음 장면이 같은 단계로 시작하게 부르는 쪽이 기억한다 */
  onBudgetStep?(step: number): void;
  /** 10초 평균 45fps 미만이면 사다리 1~3단계를 한 단계씩 자동으로 내린다. 기본 true — 성능 스파이크(?perf=1)는 false 로 측정 중 단계를 고정한다 */
  autoDegrade?: boolean;
  /** 프레임마다 render 호출·이름표 투영·쓰기에 걸린 CPU 시간(ms). 있을 때만 잰다 — 제품은 넘기지 않는다(06-14 HUD 의 p95) */
  onFrame?(stats: { renderMs: number; tagsMs: number }): void;
  lighting?: LightingPhase;
  loadModules?: () => Promise<WorldModules>;
  /**
   * 방의 맵 id(view.map, 로비·시작 전은 bar — 기본). 렌더러 생성·클라이언트 이동 예측 마스크·입장 방향·무대 윗면 높이를 고른다(MAP-06, D-22).
   * 런타임을 만들 때 한 번 읽는다 — 맵이 바뀌는 화면 전환은 새 런타임(새 렌더러)을 만든다. 서버는 같은 shared MapDef 를 쓴다
   */
  mapId?(): MapId;
  /** 실제 재즈 바와 같은 가까운 구도를 쓴다. 단독 카메라 실험은 별도 설정을 쓸 수 있다. */
  compactBar?: boolean;
  raf?: (cb: FrameRequestCallback) => number;
  caf?: (id: number) => void;
  storage?: Storage | null;
  /** 목적지 링이 생기거나(탭)·보정되거나(구간 끝점)·없어질 때 한 번씩 불린다 — 루트의 data-ring 용 */
  onRing?: (at: { x: number; z: number } | null) => void;
  /**
   * 유령 그림으로 그리고 있는 좌석(오름차순)·그림 준비 여부·배율·좌석별 몸 방향(root.rotation.y, 라디안 소수 둘째)이 바뀔 때만 한 번 불린다 — E2E 훅 window.__mfGhosts 용(0083-2, T-18.1-41, 22-02).
   * 좌석 번호·준비 여부·배율·방향뿐이다(직업·의상 없음)
   */
  onGhosts?: (state: { seats: number[]; ready: boolean; scale: number; facing: number[] }) => void;
  /**
   * 결과 화면(11-05)이 장면 표의 costume 으로 실제로 입힌 직업 의상 표(좌석 → 의상 id)와 scene dim 으로 어두워진 좌석(오름차순)이 바뀔 때만 한 번 불린다.
   * 화면이 정한 값이 아니라 런타임이 적용한 값이다(E2E 훅 window.__mfResult). 제품 화면은 넘기지 않아도 된다. 결과 장면이 아니면 한 번도 불리지 않는다
   */
  onCostumes?: (costumes: Readonly<Record<number, string>>, dimmed: readonly number[]) => void;
  /** 그리는 좌석별 무대 기본 의상 표(좌석 → 의상 id, 결과 화면 직업 의상과 무관)가 바뀔 때만 한 번 불린다 — E2E 훅 window.__mfLooks 용(10-04, L33). 제품은 넘기지 않는다 */
  onLooks?: (looks: Readonly<Record<number, string>>) => void;
  /** 핀 조명이 지금 비추는 좌석(없으면 null)·켜짐 수준(0~1)이 바뀔 때 불린다 — E2E 훅 window.__mfPin 용(09.1.1-11). 제품은 넘기지 않는다 */
  onPin?: (pin: { seat: number | null; strength: number }) => void;
  /** 사람 동작이 시작되거나 재생 목록이 바뀔 때 불린다 — E2E 훅 window.__mfEmotes 용(10-03, L33). last 는 마지막으로 받아 그린 프레임의 사본, playing 은 재생 중 좌석(도착 순서). 제품은 넘기지 않는다 */
  onEmotes?: (state: { last: { seat: number; id: EmoteId; n: number } | null; playing: readonly number[] }) => void;
  /** 카메라 줌이 렌더러에 새로 보내질 때 소수 셋째 자리로 불린다 — E2E 훅 window.__mfPin.zoom 용(09.1.1-13). 제품은 넘기지 않는다 */
  onZoom?: (zoom: number) => void;
  /** 카메라 시점이 바뀌었거나 배율이 바뀔 때 불린다(window.__mfCamera, 21-09 L33). mode 는 지금 실제로 그리는 시점, scale 은 px/단위(소수 둘째) */
  onCamera?: (state: { mode: "follow" | "fixed"; scale: number; projection?: "eye" | "wide" | "shot" }) => void;
  /**
   * 프레임마다 이름표 쓰기 다음에 한 번 불린다(15-05). project(x, z) 는 월드 바닥점(발끝)의 화면 좌표(host 기준 px)를 돌려준다 —
   * 이 콜백 안에서 DOM 에 직접 쓸 수 있다(React 상태를 프레임마다 바꾸지 않는다). 투영할 수 없으면 null
   */
  onProject?: (project: (x: number, z: number) => { sx: number; sy: number } | null, now: number) => void;
}

export interface WorldRuntime {
  start(): Promise<void>;
  syncPlayers(): void;
  invalidateTagSizes(): void;
  /** seat 이 손사래(deny)를 하고 놀란 표정을 한 번 짓는다 — 지목 선두가 바뀌었을 때의 반응(결정 0049). 그릴 캐릭터가 없으면 아무것도 하지 않는다 */
  deny(seat: number): void;
  /** 재생 중인 사람 동작을 모두 부드럽게 끝낸다 — 단계가 바뀔 때 밤 → 아침으로 동작이 이어져 보이지 않게(10-03, T-10-10) */
  stopAllEmotes(): void;
  setLightGraphics(on: boolean): void;
  /** seat 이 놀란 표정(surprise)만 한 번 짓는다 — 손사래 없음. 암살당한 본인의 0.7초 연출(09-20, NIGHT-11). 그릴 캐릭터가 없으면 아무것도 하지 않는다 */
  surprise(seat: number): void;
  /**
   * seat 이 동작 id 를 한 번 재생한다 — 서버 프레임을 거치지 않는 화면 연출용(결과 화면의 박수, 11-05).
   * 서버 동작과 같은 재생 목록·동시 상한(EMOTE_RENDER_MAX)을 쓴다. 그릴 캐릭터가 없으면 아무것도 하지 않는다. E2E 훅의 last(받은 프레임)는 바꾸지 않는다
   */
  emote(seat: number, id: EmoteId): void;
  /**
   * 게임 단계의 장면 상태(08-08 SceneLook)를 건넨다. 표에 없는(show 아닌) 좌석은 캐릭터를 만들지 않고 이미 있으면 퇴장시키며,
   * ghost 좌석은 반투명으로 그린다. null 이면 장면이 없는 것(로비) — 6페이즈 동작 그대로다.
   */
  setScene(look: SceneLook | null): void;
  /** 화면 좌표의 탭. 받아들이면 바닥 교점(월드 단위)을 돌려주고 목적지 링을 바로 띄운다 */
  tap(clientX: number, clientY: number): { x: number; z: number } | null;
  /** 이름표가 아닌 화면상의 캐릭터 몸에 맞은 유효 좌석을 돌려준다. */
  suspectAt(clientX: number, clientY: number): number | null;
  tableSeatAt(clientX: number, clientY: number): number | null;
  panTable(deltaX: number): void;
  /**
   * 월드 단위 목적지로 걷는다 — tap 이 바닥 교점을 얻은 뒤와 같은 경로(링을 바로 띄우고 목적지를 돌려준다).
   * 서버로 보내는 일과 notifyMoveSent 는 부른 쪽이 탭과 똑같이 한다
   */
  walkTo(x: number, z: number): { x: number; z: number } | null;
  /**
   * move 를 보낸 직후 부른다(서버 시각 at, 응답 없음 시계의 시작).
   * dest(보낸 1/100 정수 목적지)가 있으면 내 캐릭터가 같은 길로 바로 걷기 시작한다. 없으면 예측 없이 서버 구간만 따른다.
   */
  notifyMoveSent(at: number, dest?: { x: number; z: number }): void;
  /** move 를 보내지 못했을 때: 링을 거둔다(알림 없음 — 연결 띠가 알린다) */
  cancelMove(): void;
  retry(): Promise<void>;
  dispose(): void;
  /** 서버 시각 t(기본: 지금)의 seat 위치 */
  sample(seat: number, t?: number): { x: number; z: number } | null;
  renderer(): WorldRenderer | null;
  /** seat 의 캐릭터 핸들(없으면 null). 06-14 성능 스파이크가 동작을 재생하는 데 쓴다 — 제품 로비는 부르지 않는다(로비에서 캐릭터는 혼자 동작하지 않는다) */
  characterOf(seat: number): PlayableCharacter | null;
  costumeOf(seat: number): string | null;
  /** 지금 목적지 링의 목표 지점(없으면 null) */
  ring(): { x: number; z: number } | null;
  /** 마지막 프레임에 그린 seat 의 위치(예측·섞기 포함)와 그 프레임의 Date.now(). 없으면 null. sample 과 달리 서버 값이 아니다 */
  shown(seat: number): { x: number; z: number; at: number } | null;
  nightSeats(): ReadonlyArray<Pick<NightRestSeat, "seat" | "x" | "z">>;
  /** 지금 맵 상태 */
  status(): MapStatusState;
  /** performance.mark("map-interactive") 의 시각(ms). 아직 안 열렸으면 null */
  interactiveMs(): number | null;
  /** 좌석별 받은 종이 수와 지금 붙어 있는 종이 수(E2E 훅 window.__mfWorld.suspectNotes, 24-05 D-27). 종이가 없는 좌석은 키가 없다. 공개 값뿐이다 */
  suspectNotes(): Record<number, { total: number; visible: number }>;
}

/** 입장 지점의 방향. 없는 곳은 카메라 쪽(π/4) */
function spawnYaw(spawns: readonly Spawn[], seat: number): number {
  const n = spawns.length;
  return spawns[((seat % n) + n) % n]?.yaw ?? Math.PI / 4;
}

const EMPTY_NOTES: readonly number[] = [];

function sameList(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const easeOut = (p: number): number => 1 - (1 - p) * (1 - p) * (1 - p);

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

interface Actor {
  seat: number;
  handle: CharacterHandle;
  /** 표정 병합 선행(prewarm)을 걸어 둔 유휴 작업 id. 없으면 null */
  idleId: number | null;
  /** 생성 때 root.scale (캐릭터 자체 크기). 연출 배율은 여기에 곱한다 */
  base: number;
  pos: { x: number; z: number };
  /** 마지막으로 그린 구간(예측 또는 서버). 바뀌면 화면 위치 차이를 새로 잡는다 */
  seg: Segment | undefined;
  /** 구간이 바뀐 순간의 화면 위치 차이(그린 위치 − 새 구간 위치). blendRemaining 만큼 남는다 */
  off: { x: number; z: number };
  /** off 를 잡은 Date.now() */
  offAt: number;
  yaw: number;
  /** 걷는 선분의 방향(travelYaw). 구간이 끝나도 남겨 두어 돌던 중이면 마저 돈다. 멈춘 뒤에는 새로 정하지 않는다 */
  yawGoal: number | null;
  barSeat: number | undefined;
  gazeYaw: number;
  gazePitch: number;
  pointYaw: number;
  headY: number;
  dim: boolean;
  /** 지금 손가락 자세(holdPose("point"))를 유지하나 */
  pointing: boolean;
  /** handle.setRing 에 마지막으로 보낸 고리 종류(null = 고리 없음) */
  ringKind: string | null;
  suspectOutline: "pulse" | "fixed" | null;
  /** 유령 또는 결과 화면에서 handle.setOpacity 에 마지막으로 보낸 불투명도 */
  fadeOpacity: number;
  dusting: boolean;
  /** 지금 유령으로 그리고 있나(handle.setGhost 에 마지막으로 보낸 값) */
  ghost: boolean;
  /** 유령이 된 시각(ms) — 유령 그림이 0 → 0.88 로 오르는 시작점 */
  ghostAt: number;
  /** handle.setGhost 에 마지막으로 보낸 밝기 배율(유령일 때) */
  ghostTint: number;
  /** handle.setNotes 에 마지막으로 보낸(또는 맞춘) 종이 목록. null = 아직 장면을 받은 적 없음(처음 받는 목록은 모션 없이 맞춘다, 24-05) */
  notes: readonly number[] | null;
  /** 결과 화면 장면 표(costume)로 지금 입고 있는 직업 의상(없으면 null) — 고른 look 과 별개 */
  costume: string | null;
  /** 연결 끊김으로 어둡게 그리나 */
  away: boolean;
  /** 결과 화면 장면 표(dim)로 어둡게 그리나 */
  sceneDim: boolean;
  /** 무대 기본 의상. 로비 선택 또는 공통 코트이며, 직업 의상이 걷히면 이 값으로 돌아온다 */
  look: string;
  animal: AnimalId | undefined;
  /** 등장 시작 시각(없으면 서 있다) */
  enter: number | null;
  /** 퇴장 시작 시각 */
  exit: number | null;
  tag: HTMLElement | null;
  tagStyle: string;
  tagAlpha: string;
  tagZ: string;
  /** 이름표 크기(px). 처음 필요할 때 한 번 재고 view 가 바뀔 때(syncPlayers) 다시 잰다 */
  tagSize: { w: number; h: number } | null;
  /** 지금 래퍼에 data-front 가 붙어 있나 */
  tagFront: boolean;
}

interface Ring {
  /** 지금 그려지는 위치 */
  at: { x: number; z: number };
  /** 마지막으로 알린(또는 ack 로 정해진) 목표 */
  target: { x: number; z: number };
  from: { x: number; z: number } | null;
  to: { x: number; z: number } | null;
  slideStart: number;
  acked: boolean;
  endsAt: number;
  fadeStart: number | null;
}

export function createWorldRuntime(deps: WorldRuntimeDeps): WorldRuntime {
  const { host, store, tagLayer } = deps;
  const raf = deps.raf ?? ((cb: FrameRequestCallback) => requestAnimationFrame(cb));
  const caf = deps.caf ?? ((id: number) => cancelAnimationFrame(id));
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
  // 방의 맵(D-22): 런타임 수명 동안 하나. 이동 예측·입장 방향·무대 높이가 같은 표(shared MapDef)를 읽는다
  const mapId: MapId = deps.mapId?.() ?? "bar";
  const map = mapOf(mapId);
  const compactBar = mapId === "bar" && deps.compactBar === true;
  const barPan = { minX: -BAR_ROOM_HALF, maxX: BAR_ROOM_HALF, minZ: -BAR_ROOM_HALF, maxZ: BAR_ROOM_HALF };

  let disposed = false;
  let bootGen = 0;
  let renderer: WorldRenderer | null = null;
  let kit: WorldModules["characterKit"] | null = null;
  let rafId: number | null = null;
  let status: MapStatusState = initialMapStatus;
  let offRendererStatus: (() => void) | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let interactiveAt: number | null = null;
  let visibilityBound = false;

  const degrade = createAutoDegrade({ enabled: deps.autoDegrade !== false, step: deps.budgetStep ?? DEFAULT_BUDGET_STEP, light: deps.lightGraphics, setBudget: (n) => renderer?.setBudget(n), onStep: deps.onBudgetStep });

  let look: SceneLook | null = null;
  /** 렌더러에 마지막으로 보낸 조명 단계·긴장 키·확대(바뀔 때만 다시 보낸다) */
  let lightSent: LightingPhase | null = null;
  let lightReduced = false;
  let tensionKey: string | null = "0";
  /** 핀 조명(결정 0066-6): 켜짐 수준 0~1, 마지막으로 비춘 자리, 이어짐 키(다른 좌석으로 건너뛰면 다시 켠다), 렌더러·훅에 마지막으로 보낸 키 */
  let pinK = 0;
  let pinPos: { x: number; z: number } | null = null;
  let pinSeatKey: string | null = null;
  let beamsOn = false;
  let pinSentKey: string | null = "-";
  let pinHookKey: string | null = null;
  /** 분필 윤곽: 마지막으로 렌더러에 보낸 자리·불투명도 키(바뀔 때만 다시 보낸다) */
  let chalkKey: string | null = "-";
  /** 분필 자리 키(불투명도 제외)와 그려지기 시작한 시각(ms, 그리는 중이 아니면 null). 장면이 있는 프레임에서 분필이 없던 적이 있어야 '새로 나타남' 이다(첫 장면·재접속은 즉시) */
  let chalkPos = "-";
  let chalkDrawFrom: number | null = null;
  let chalkSawNone = false;
  /** 내 캐릭터 빛: 마지막으로 보낸 자리 키(nightCitizen 이 아니면 "-") */
  let selfLightKey: string | null = "-";
  let zoomSent = 1;
  /** 지금 그리는 확대와, 고정 카메라로 옮기는 중인 전환(고정이 아니면 null) */
  let zoomCur = 1;
  let fixed: { zoom: number; start: number; from: { x: number; z: number; off: number; zoom: number } } | null = null;
  let zoomBackFrom = 1;
  let zoomBackStart = 0;
  let cameraSent = "";
  let tableView: {
    seat: number; mode: "eye" | "wide"; center: number;
    centerTable: boolean;
    focus: number | undefined; focusAt: number | undefined; yaw: number; pitch: number;
    goalYaw: number; goalPitch: number; horizontalFov: number; panning: boolean;
    /** 말한 사람 쪽으로 천천히 도는 중(결정 0138) */
    following: boolean;
    /** 마지막으로 따라간 말과 그때의 서버 시각 */
    voiceAt: number; turnedAt: number;
    /** 사람이 직접 화면을 돌리거나 대상을 고른 서버 시각. 잠시 그 방향을 지킨다 */
    touchedAt: number;
  } | null = null;
  let nightRenderer: WorldRenderer | null = null;
  let nightLook: SceneLook | null = null;
  let nightHideSeat: number | undefined;
  let nightRestSeats: NightRestSeat[] = [];
  /** 이 좌석을 그리나: 장면이 없으면 view 의 모든 좌석, 있으면 표에서 show 인 좌석만 */
  const isShown = (seat: number): boolean => look === null || look.seats[seat]?.show === true;
  /**
   * 이 좌석을 세울 구간: 서버가 지금 준 구간, 없으면 — 장면 표가 이 좌석을 유령으로(또는 처형 연출 중으로) 그릴 때 — 저장소가 마지막으로 받은 구간(18.1 C-6).
   * 산 사람 소켓은 탈락자의 새 구간을 보내지 않아 snap 이 좌석을 빼도 유령은 그 자리에 남는다. 받은 적이 없으면 undefined(그리지 않는다).
   */
  const segFor = (seat: number): Segment | undefined => {
    const server = store.segOf(seat);
    if (server !== undefined) return server;
    const l = look?.seats[seat];
    return l !== undefined && (l.ghost || l.fadeAt !== undefined) ? store.lastSegOf(seat) : undefined;
  };
  const mix = (a: number, b: number, e: number): number => (e >= 1 ? b : a + (b - a) * e);

  const actors = new Map<number, Actor>();
  const pendingEntered = new Set<number>();
  // 서버 동작 프레임(10-03, D-9): 눌렀을 때 미리 재생하는 경로는 없다 — 보낸 사람도 이 프레임으로만 재생한다
  let lastEmote: { seat: number; id: EmoteId; n: number } | null = null;
  /** 지금 재생 중인 사람 동작(도착 순서). 상한 EMOTE_RENDER_MAX 를 지킨다 — 시스템 반응 deny 는 넣지 않는다 */
  let emotePlaying: PlayingEmote[] = [];
  function emitEmotes(): void {
    deps.onEmotes?.({ last: lastEmote === null ? null : { ...lastEmote }, playing: emotePlaying.map((p) => p.seat) });
  }
  function stopHandleEmote(seat: number): void {
    (actors.get(seat)?.handle as PlayableCharacter | undefined)?.stopEmote?.();
  }
  /** seat 이 지금 사람 동작을 재생 중인가(끝난 항목은 아직 걷지 않았어도 아니다) */
  function isEmoting(seat: number, now: number): boolean {
    return emotePlaying.some((p) => p.seat === seat && p.until > now);
  }
  /** 끝난 항목·걷는 좌석을 목록에서 걷어 내고 바뀌었으면 알린다 */
  function sweepEmotes(now: number, walking: ReadonlySet<number>): void {
    if (emotePlaying.length === 0) return;
    const next = emotePlaying.filter((p) => p.until > now && !walking.has(p.seat) && actors.has(p.seat));
    if (next.length === emotePlaying.length) return;
    emotePlaying = next;
    emitEmotes();
  }
  /** 동작 하나를 재생 목록에 넣고 재생한다(서버 프레임·화면 연출 공통). 넣었으면 true */
  function startEmote(seat: number, id: EmoteId, target?: number): boolean {
    const a = actors.get(seat);
    if (a === undefined || a.exit !== null || (look?.nightTable?.[seat] && !look.seats[seat]?.ghost)) return false;
    const now = Date.now();
    // 상한: 새 동작은 항상 재생하고, 넘치면 가장 먼저 시작한 것을 부드럽게 끝낸다(D-13). 순서는 도착 순서다
    const reduced = deps.reducedMotion();
    const incoming = { seat, until: now + emoteDurationMs(id, reduced) };
    const directed = id === "point" && target !== undefined ? { ...incoming, target } : incoming;
    const admitted = admitEmote(emotePlaying, directed, now, EMOTE_RENDER_MAX);
    for (const stop of admitted.stopSeats) stopHandleEmote(stop);
    emotePlaying = admitted.playing;
    (a.handle as PlayableCharacter).playEmote?.(id, { reduced }); // 모션 줄이기에서도 다른 사람의 동작은 정보라 재생한다(O-5)
    return true;
  }
  const offEmote = store.onEmote((f) => {
    if (disposed) return;
    if (!startEmote(f.seat, f.id, f.target)) return;
    lastEmote = { seat: f.seat, id: f.id, n: f.n };
    emitEmotes();
  });
  const gate = createTapGate();
  let ring: Ring | null = null;
  // 내 이동 추적(결정 0059-2): 보낸 move 와 서버가 적용한 move 수를 맞춰 응답을 알아보고, 예측 구간을 든다
  const own = createOwnMoves(store.moveSeqOf(deps.mySeat()));
  let ackTimer: ReturnType<typeof setTimeout> | null = null;
  let lastDrawAt = 0;
  let cue: { at: { x: number; z: number }; start: number } | null = null;
  let cueTimer: ReturnType<typeof setTimeout> | null = null;
  let cueStarted = false;

  let lastFrameAt = 0;
  let cam: { x: number; z: number } | null = null;
  let lastEpoch = store.currentEpoch();
  let resync = true;
  let offsetCur: number | null = null;
  let offsetTarget = 0;
  let offsetFrom = 0;
  let offsetStart = 0;
  let seenSize = { w: 0, h: 0 };
  let resizeTimer: ReturnType<typeof setTimeout> | null = null;

  function size(): { w: number; h: number } {
    const w = host.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 0) || 1;
    const h = host.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 0) || 1;
    return { w, h };
  }

  // ---------- 상태기계 ----------

  function dispatch(e: MapStatusEvent): void {
    const prev = status;
    const next = mapStatusReducer(prev, e);
    if (next === prev) return;
    status = next;
    deps.onStatus(next);
    if (next.status === "ready") {
      if (prev.status === "loading") {
        markInteractive();
        startCueWait();
      } else {
        resync = true; // 복구·재생성 뒤 첫 프레임: 카메라와 모든 캐릭터를 서버 위치에 바로 놓는다
        lightSent = null; // 새 렌더러에는 조명·긴장·확대를 다시 보낸다
        tensionKey = null;
        pinSentKey = null;
        chalkKey = null;
        selfLightKey = null;
        zoomSent = Number.NaN;
      }
    }
    // 소실·재생성 동안만 1초 tick 으로 시간을 알린다
    const ticking = next.status === "lost" || next.status === "recreating";
    if (ticking && tickTimer === null) {
      tickTimer = setInterval(() => {
        // 숨은 탭에서는 세지 않는다. 돌아오면 onVisibility 의 visible 이벤트가 시계를 그때부터 다시 시작한다(06 리뷰 WR-02).
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        dispatch({ t: "tick", now: Date.now() });
      }, TICK_MS);
    } else if (!ticking && tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    // 렌더러 재생성은 소실 한 번에 한 번이다(T-06-06)
    if (shouldRecreate(prev, next) && renderer !== null) {
      renderer
        .recreate()
        .then(() => {
          if (!disposed && status.status === "recreating") dispatch({ t: "recreated" });
        })
        .catch(() => {
          // 재생성이 실패하면 5초 tick 이 [새로 고침] 카드로 끝낸다
        });
    }
  }

  function markInteractive(): void {
    if (interactiveAt !== null) return;
    try {
      const mark = performance.mark("map-interactive");
      interactiveAt = mark?.startTime ?? performance.now();
    } catch {
      interactiveAt = typeof performance !== "undefined" ? performance.now() : 0;
    }
  }

  /** 렌더러가 알리는 소실·복구·재생성을 상태기계로 넣는다 */
  function onRendererStatus(e: RendererStatusEvent): void {
    if (disposed) return;
    if (e.t === "lost") {
      if (status.status === "loading") {
        // 불러오는 중의 소실은 리듀서가 무시한다 — 불러오기 실패로 처리하고 렌더러를 정리한다
        dispatch({ t: "loadError" });
        teardownRenderer();
      } else {
        dispatch({ t: "lost", at: Date.now() });
      }
      return;
    }
    dispatch({ t: e.t });
  }

  function onVisibility(): void {
    if (disposed || renderer === null) return;
    if (document.visibilityState === "hidden") {
      if (rafId !== null) caf(rafId);
      rafId = null;
      return;
    }
    if (renderer.isContextLost()) dispatch({ t: "visible", contextLost: true, at: Date.now() });
    resync = true;
    lastFrameAt = Date.now();
    schedule();
  }

  /** 렌더러와 캐릭터를 정리한다(불러오는 중 소실, dispose) */
  function teardownRenderer(): void {
    if (rafId !== null) caf(rafId);
    rafId = null;
    offRendererStatus?.();
    offRendererStatus = null;
    clearRing();
    hideCue();
    const r = renderer;
    renderer = null;
    nightRenderer = null;
    nightLook = null;
    nightRestSeats = [];
    kit = null;
    for (const a of actors.values()) {
      cancelPrewarm(a);
      r?.removeCharacter(a.seat);
      a.handle.dispose();
    }
    actors.clear();
    cam = null;
    offsetCur = null;
    resync = true;
    r?.dispose();
  }

  // ---------- 불러오기 ----------

  async function boot(): Promise<void> {
    const gen = ++bootGen;
    const alive = (): boolean => !disposed && gen === bootGen;
    let mods: WorldModules;
    try {
      mods = await (deps.loadModules ?? loadWorld)();
    } catch {
      if (alive()) dispatch({ t: "loadError" });
      return;
    }
    if (!alive()) return;
    const s = size();
    let r: WorldRenderer;
    try {
      r = await mods.createThreeRenderer({ host, width: s.w, height: s.h, budgetStep: degrade.step(), allowSoftware: deps.allowSoftware, mapId, compactBar });
    } catch {
      if (alive()) dispatch({ t: "unsupported" });
      return;
    }
    if (!alive()) {
      r.dispose();
      return;
    }
    renderer = r;
    kit = mods.characterKit;
    seenSize = s;
    offRendererStatus = r.onStatus(onRendererStatus);
    lightSent = look?.lighting ?? deps.lighting ?? "talk";
    lightReduced = deps.reducedMotion();
    r.setLighting(lightSent);
    syncPlayers();
    lastFrameAt = Date.now();
    schedule();
  }

  // ---------- 사람 ----------

  function applyDim(a: Actor, dim: boolean): void {
    if (a.dim === dim) return;
    a.dim = dim;
    a.handle.setDim(dim);
  }

  /** 연결 끊김 어둠과 결과 화면 어둠(scene dim)을 합쳐 한 번만 적용한다 */
  function refreshDim(a: Actor): void {
    applyDim(a, a.away || a.sceneDim);
  }

  function setActorRing(a: Actor, kind: string | null): void {
    if (kind === a.ringKind) return;
    a.ringKind = kind;
    a.handle.setRing?.(ringColorOfAttr(kind));
  }

  /** 결과 화면 직업 의상·어둠 표가 바뀌었나(적용·해제·액터 제거) — 프레임 끝에서 한 번 알린다. 처음 표는 비어 있어 아무것도 입히지 않은 장면은 알리지 않는다 */
  let costumesSent = JSON.stringify([{}, []]);
  function emitCostumes(): void {
    if (deps.onCostumes === undefined) return;
    const map: Record<number, string> = {};
    const dimmed: number[] = [];
    for (const a of [...actors.values()].sort((x, y) => x.seat - y.seat)) {
      if (a.costume !== null) map[a.seat] = a.costume;
      if (a.sceneDim) dimmed.push(a.seat);
    }
    const sig = JSON.stringify([map, dimmed]);
    if (sig === costumesSent) return;
    costumesSent = sig;
    deps.onCostumes(map, dimmed);
  }

  /** 반투명 몸으로 그리는 유령 좌석과 몸 방향이 바뀌었으면 프레임 끝에서 알린다 */
  let ghostsSent = "";
  function emitGhosts(): void {
    if (deps.onGhosts === undefined) return;
    const ghosts: Actor[] = [];
    for (const a of actors.values()) if (a.ghost) ghosts.push(a);
    ghosts.sort((x, y) => x.seat - y.seat);
    const seats = ghosts.map((a) => a.seat);
    const facing = ghosts.map((a) => Math.round(a.yaw * 100) / 100);
    const ready = kit !== null;
    const sig = JSON.stringify([seats, ready, facing]);
    if (sig === ghostsSent) return;
    ghostsSent = sig;
    deps.onGhosts({ seats, ready, scale: 1, facing });
  }

  /** 동작이 쓰는 표정의 머리 병합을 표정마다 따로 유휴 시간에 미리 만든다(O-10). requestIdleCallback 이 없으면 첫 사용 때 병합한다 */
  const PREWARM_ORDER = ["angry", "sus", "surprise", "happy", "cry"] as const;
  type IdleScheduler = { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (id: number) => void };
  function prewarmLater(a: Actor, i = 0): void {
    const ric = (globalThis as IdleScheduler).requestIdleCallback;
    if (typeof ric !== "function" || i >= PREWARM_ORDER.length) {
      a.idleId = null;
      return;
    }
    a.idleId = ric(() => {
      a.idleId = null;
      if (disposed || actors.get(a.seat) !== a) return;
      (a.handle as PlayableCharacter).prewarm?.(PREWARM_ORDER[i]);
      prewarmLater(a, i + 1);
    });
  }
  function cancelPrewarm(a: Actor): void {
    if (a.idleId === null) return;
    (globalThis as IdleScheduler).cancelIdleCallback?.(a.idleId);
    a.idleId = null;
  }

  /** 그리는 좌석의 무대 기본 의상 표가 바뀌었을 때만 알린다(E2E 훅용). 결과 화면 직업 의상과 무관하게 a.look 이다 */
  let looksSent = "";
  function emitLooks(): void {
    if (deps.onLooks === undefined) return;
    const map: Record<number, string> = {};
    for (const a of actors.values()) map[a.seat] = a.look;
    const sig = JSON.stringify(map);
    if (sig === looksSent) return;
    looksSent = sig;
    deps.onLooks(map);
  }

  /** 고른 의상 적용(applyOutfit)의 단일 경로 — 의상을 실제로 바꾼 뒤: 표정 병합 선행(prewarm)을 그 캐릭터에 다시 건다 — 의상마다 머리 병합 키가 다르다(이전 의상 것은 character 가 해제한다) */
  function wear(a: Actor, outfit: string): void {
    a.handle.applyOutfit?.(outfit);
    cancelPrewarm(a);
    prewarmLater(a);
  }

  function removeActor(a: Actor): void {
    cancelPrewarm(a);
    renderer?.removeCharacter(a.seat);
    a.handle.dispose();
    actors.delete(a.seat);
    emitLooks();
  }

  function beginExit(seat: number, now: number): void {
    const a = actors.get(seat);
    if (a === undefined || a.exit !== null) return;
    if (deps.reducedMotion()) removeActor(a);
    else a.exit = now;
  }

  /** view 가 바뀔 때마다: view 에 없는 seat 의 구간을 지우고 퇴장 연출, 끊김 어둡게를 맞춘다 */
  function syncPlayers(): void {
    if (disposed) return;
    const players = deps.players();
    const now = Date.now();
    for (const seat of store.retainSeats(players.map((p) => p.seat))) beginExit(seat, now);
    for (const p of players) {
      const a = actors.get(p.seat);
      if (a === undefined) continue;
      a.away = !p.connected;
      refreshDim(a);
      if (p.animal !== a.animal) {
        a.animal = p.animal;
        a.handle.applyAnimal?.(p.animal);
        cancelPrewarm(a);
        prewarmLater(a);
      }
      // 무대 기본 의상이 바뀌면 그 좌석만 갈아입는다. 결과 화면의 직업 의상(costume)을 입는 중에는 값만 갱신한다 — costume 이 걷힐 때 최신 look 으로 돌아온다
      const want = p.look ?? DEFAULT_LOOK;
      if (want !== a.look) {
        a.look = want;
        if (a.costume === null) wear(a, want);
      }
    }
    emitLooks();
    // 닉네임·표시가 바뀔 수 있어 이름표 크기를 다음 프레임에 다시 잰다
    invalidateTagSizes();
  }

  function invalidateTagSizes(): void {
    for (const a of actors.values()) a.tagSize = null;
  }

  function createActor(seat: number, now: number): void {
    if (renderer === null || kit === null) return;
    const p = deps.players().find((p) => p.seat === seat);
    const chosen = p?.look ?? DEFAULT_LOOK;
    const handle = p?.animal === undefined
      ? kit.create(figForSeat(seat), chosen)
      : kit.create(figForSeat(seat), chosen, p.animal);
    const startSeg = segFor(seat);
    const at = startSeg === undefined ? null : positionAt(startSeg, deps.serverNow());
    const a: Actor = {
      seat,
      handle,
      idleId: null,
      base: handle.root.scale.x,
      pos: at ?? { x: 0, z: 0 },
      seg: startSeg,
      off: { x: 0, z: 0 },
      offAt: now,
      yaw: spawnYaw(map.spawns, seat),
      yawGoal: null,
      barSeat: undefined,
      gazeYaw: 0,
      gazePitch: 0,
      pointYaw: 0,
      headY: 0,
      dim: false,
      pointing: false,
      ringKind: null,
      suspectOutline: null,
      fadeOpacity: 1,
      dusting: false,
      ghost: false,
      ghostAt: 0,
      ghostTint: 1,
      notes: null,
      costume: null,
      away: false,
      sceneDim: false,
      look: chosen,
      animal: p?.animal,
      enter: null,
      exit: null,
      tag: null,
      tagStyle: "",
      tagAlpha: "",
      tagZ: "",
      tagSize: null,
      tagFront: false,
    };
    // 첫 snap 에 있던 사람은 바로 서 있고, 뒤에 move 로 들어온 사람만 내려앉는다
    if (pendingEntered.delete(seat) && !deps.reducedMotion()) a.enter = now;
    handle.setYaw(a.yaw);
    handle.root.position.set(a.pos.x, 0, a.pos.z);
    renderer.addCharacter(seat, handle);
    actors.set(seat, a);
    prewarmLater(a);
    if (p !== undefined) {
      a.away = !p.connected;
      refreshDim(a);
    }
    emitLooks();
  }

  // ---------- 링·손짓 링 ----------

  function clearAckTimer(): void {
    if (ackTimer === null) return;
    clearTimeout(ackTimer);
    ackTimer = null;
  }

  function clearRing(): void {
    if (ring === null) return;
    ring = null;
    renderer?.setMarker("ring", null, 1, 0);
    deps.onRing?.(null);
  }

  /** 내 이동의 응답을 센다. 프레임마다, 그리고 응답 없음 시계가 끝날 때(숨은 탭은 프레임이 없다) 부른다 */
  function observeOwnMove(now: number): void {
    const ev = own.observe(store.moveSeqOf(deps.mySeat()), store.segOf(deps.mySeat()));
    if (ev === "answered") {
      clearAckTimer();
      const mineSeg = store.segOf(deps.mySeat());
      if (ring !== null && !ring.acked && mineSeg !== undefined) ackRing(ring, mineSeg, now);
    } else if (ev === "reset") {
      clearAckTimer();
      clearRing();
    }
  }

  function ackRing(g: Ring, s: Segment, now: number): void {
    g.acked = true;
    const n = s.p.length;
    const to = n >= 2 ? { x: (s.p[n - 2] ?? 0) / UNIT, z: (s.p[n - 1] ?? 0) / UNIT } : g.at;
    g.endsAt = segmentEndsAt(s);
    g.target = to;
    if (deps.reducedMotion()) {
      g.at = { ...to };
    } else {
      g.from = { ...g.at };
      g.to = to;
      g.slideStart = now;
    }
    deps.onRing?.(to);
  }

  /**
   * 핀 조명(결정 0066-6): look.pin 과 서버 시각으로 비출 자리를 정하고 켜짐 수준을 180ms 켜기·420ms 끄기로 옮겨 렌더러에 보낸다(바뀔 때만).
   * 대상 좌석의 캐릭터가 없으면 핀을 끈다. 다른 좌석으로 바뀌면 수준을 0 으로 내려 다시 켠다. 렌더러의 광원·메시는 늘리지 않는다
   */
  /** 핀 조명이 비출 수 있는 좌석의 자리: 몸이 있을 때만 */
  function litPos(seat: number): { x: number; z: number } | undefined {
    return actors.get(seat)?.pos;
  }

  function updatePin(r: WorldRenderer, dtMs: number, sNow: number, reduced: boolean): void {
    const desc = look?.pin ?? null;
    const at = pinAt(desc, sNow);
    let pos: { x: number; z: number } | null = null;
    let seatKey: string | null = null;
    if (at.on && desc !== null) {
      if (desc.mode === "point") {
        pos = { x: desc.x, z: desc.z };
        seatKey = "p";
      } else {
        const a = litPos(desc.seat);
        if (a !== undefined) pos = { x: a.x, z: a.z };
        seatKey = `s${desc.seat}`;
      }
    }
    const want = pos !== null;
    if (pos !== null) {
      if (pinK > 0 && pinSeatKey !== null && seatKey !== pinSeatKey) pinK = 0;
      pinSeatKey = seatKey;
      pinPos = pos;
    }
    pinK = pinLevel(pinK, want, dtMs, reduced);
    const lit = pinK > 0 && pinPos !== null;
    const { strength, dim } = pinLights(pinK);
    const key = lit ? `${pinPos!.x.toFixed(2)},${pinPos!.z.toFixed(2)}|${Math.round(strength / 0.02)}|${Math.round(dim / 0.02)}` : "-";
    if (key !== pinSentKey) {
      pinSentKey = key;
      r.setPin?.(lit ? { x: pinPos!.x, z: pinPos!.z, strength } : null, lit ? dim : 1);
    }
    if (deps.onPin !== undefined) {
      const seat = want ? (at.seat ?? null) : null;
      const hookKey = `${seat ?? "-"}|${pinK <= 0 ? 0 : Math.max(1, Math.round(pinK / 0.05))}`; // 0 은 따로 구분한다(꺼짐 도착을 놓치지 않게)
      if (hookKey !== pinHookKey) {
        pinHookKey = hookKey;
        deps.onPin({ seat, strength: pinK });
      }
    }
  }

  /** ownNow = 내 캐릭터를 그리는 시각(서버 시각 + 앞섬) — 링은 화면에서 내 캐릭터가 닿는 순간에 사라진다 */
  function updateRing(r: WorldRenderer, now: number, ownNow: number): void {
    const g = ring;
    if (g === null) return;
    if (g.acked) {
      if (g.from !== null && g.to !== null) {
        const p = Math.min(1, (now - g.slideStart) / RING_MS);
        const e = easeOut(p);
        g.at = { x: g.from.x + (g.to.x - g.from.x) * e, z: g.from.z + (g.to.z - g.from.z) * e };
        if (p >= 1) {
          g.at = { ...g.to };
          g.from = null;
          g.to = null;
        }
      }
      if (g.fadeStart === null && ownNow >= g.endsAt) g.fadeStart = now;
    }
    let opacity = 1;
    if (g.fadeStart !== null) {
      const p = (now - g.fadeStart) / RING_MS;
      if (p >= 1) {
        clearRing();
        return;
      }
      opacity = 1 - p;
    }
    r.setMarker("ring", g.at, pulse(now), opacity);
  }

  function pulse(elapsed: number): number {
    if (deps.reducedMotion()) return 1;
    return 1 + (PULSE_MAX - 1) * Math.sin(Math.PI * ((elapsed % PULSE_MS) / PULSE_MS));
  }

  function readCueKey(): boolean {
    try {
      return storage?.getItem(WALK_CUE_KEY) != null;
    } catch {
      return false;
    }
  }

  function writeCueKey(): void {
    try {
      storage?.setItem(WALK_CUE_KEY, "1");
    } catch {
      // 저장소를 못 쓰는 환경(개인 모드): 이번 방문에서만 본다
    }
  }

  /** 맵이 처음 열린 뒤 600ms 에 손짓 링을 띄운다(처음 방문한 기기에서만) */
  function startCueWait(): void {
    if (cueStarted) return;
    cueStarted = true;
    if (readCueKey()) return;
    cueTimer = setTimeout(() => {
      cueTimer = null;
      const mine = actors.get(deps.mySeat());
      if (disposed || mine === undefined) return;
      const k = Math.SQRT1_2 * CUE_AHEAD; // 화면 아래 방향 = +x +z
      const p = snapToWalkable(map, { x: Math.round((mine.pos.x + k) * UNIT), z: Math.round((mine.pos.z + k) * UNIT) });
      cue = { at: { x: p.x / UNIT, z: p.z / UNIT }, start: Date.now() };
      writeCueKey();
    }, CUE_DELAY_MS);
  }

  function hideCue(): void {
    if (cueTimer !== null) {
      clearTimeout(cueTimer);
      cueTimer = null;
    }
    if (cue !== null) {
      cue = null;
      renderer?.setMarker("cue", null, 1, 0);
    }
  }

  function updateCue(r: WorldRenderer, now: number): void {
    if (cue === null) return;
    const elapsed = now - cue.start;
    const reduced = deps.reducedMotion();
    if (elapsed >= (reduced ? CUE_REDUCED_MS : CUE_PULSES * PULSE_MS)) {
      hideCue();
      return;
    }
    r.setMarker("cue", cue.at, pulse(elapsed), 1);
  }

  // ---------- 프레임 ----------

  function schedule(): void {
    if (disposed || rafId !== null || renderer === null) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return; // 숨겨진 동안은 그리지 않는다(배터리)
    rafId = raf(frame);
  }

  let lastFrameErrorAt = -Infinity;

  /** 프레임 한 번의 예외는 로그로 남기되 루프를 멈추지 않는다. 계속 던져도 로그는 1초에 한 번만 낸다 */
  function reportFrameError(err: unknown): void {
    const at = Date.now();
    if (at - lastFrameErrorAt < FRAME_ERROR_LOG_MS) return;
    lastFrameErrorAt = at;
    console.error("[world] 프레임 처리 중 오류 — 다음 프레임에서 계속합니다", err);
  }

  function frame(): void {
    rafId = null;
    const r = renderer;
    if (disposed || r === null) return;
    try {
      drawFrame(r);
    } catch (err) {
      reportFrameError(err);
    } finally {
      // 한 프레임의 throw 가 다음 프레임 예약을 막아 맵이 영구 정지하지 않게 한다(06 리뷰 WR-01)
      schedule();
    }
  }

  /** 종이 목록이 마지막으로 보낸 것과 다를 때만 handle.setNotes 를 부른다(T-24-15). instant = 모션 없이 맞춘다 */
  function syncNotes(a: Actor, want: readonly number[], instant: boolean): void {
    const prev = a.notes;
    if (prev !== null && sameList(prev, want)) return;
    const first = prev === null;
    a.notes = want;
    // 처음 받는 목록이 빈 것이면 핸들에는 아직 종이가 없다 — 부르지 않는다(종이 없는 캐릭터는 비용 0)
    if (first && want.length === 0) return;
    a.handle.setNotes?.(want, { animate: !(instant || first) });
  }

  function tablePosition(seat: number, serverNow: number, mode: "live" | "anchor" | "execution" = "live"): { x: number; z: number; slot: number } | null {
    const included = look?.seats[seat];
    if (mode !== "execution" && (!included?.show || (mode === "live" && (included.ghost || included.fadeAt !== undefined)))) return null;
    if (look?.nightTable !== undefined) return look.nightTable[seat] ?? null;
    const segment = store.segOf(seat) ?? (mode === "execution" ? store.lastSegOf(seat) : undefined);
    if (!segment || segmentEndsAt(segment) > serverNow) return null;
    const position = positionAt(segment, serverNow);
    const slot = barSeatAt(position);
    return slot === undefined ? null : { ...position, slot };
  }

  function showNightRest(r: WorldRenderer, scene: SceneLook | null, hideSeat: number | undefined): void {
    if (nightRenderer === r && nightLook === scene && nightHideSeat === hideSeat) return;
    const viewChanged = nightRenderer !== r || nightHideSeat !== hideSeat;
    nightRenderer = r;
    nightLook = scene;
    nightHideSeat = hideSeat;
    const next: NightRestSeat[] = [];
    for (const [key, { x, z }] of Object.entries(scene?.nightTable ?? {})) {
      const seat = Number(key);
      const appearance = scene?.seats[seat];
      if (!appearance?.show || appearance.ghost) continue;
      next.push({ seat, x, z });
    }
    const seatsChanged = next.length !== nightRestSeats.length || next.some(({ seat, x, z }, i) => {
      const before = nightRestSeats[i]!;
      return seat !== before.seat || x !== before.x || z !== before.z;
    });
    if (viewChanged || seatsChanged) {
      nightRestSeats = next;
      r.setNightRest?.(nightRestSeats, hideSeat);
    }
  }

  function aimTable(
    r: WorldRenderer, table: SceneLook["table"], local: ReturnType<typeof tablePosition>,
    serverNow: number, dt: number, immediate: boolean, offsetY: number, size: Canvas, roomAbove: number, film: TableCamera | null,
  ): void {
    if (!table || !local) {
      r.setTableView?.(film, offsetY);
      tableView = null;
      return;
    }
    const eye = tableEyeAt(local);
    const center = tableAim(eye, { x: -local.x, y: 1.11, z: -local.z });
    // 처형된 자리의 마지막 공개 좌표를 봐 몸이 사라진 뒤에도 시선이 튀지 않게 한다.
    const departing = table.executionFocus && table.focus !== undefined ? tablePosition(table.focus, serverNow, "execution") : null;
    const centerTable = table.centerTable === true || (table.executionFocus === true && departing === null);
    const previous = tableView;
    const sameChair = previous !== null && previous.seat === local.slot && previous.mode === table.mode;
    if (!sameChair || previous.centerTable !== centerTable || previous.focus !== table.focus || previous.focusAt !== table.focusAt) {
      let other = table.executionFocus ? departing : table.focus === undefined ? null : tablePosition(table.focus, serverNow);
      if (other?.slot === local.slot) other = null;
      // 처음 앉으면 맞은편에 실제로 앉아 있는 가장 먼 상대를 본다.
      if (!other && !sameChair && !centerTable) {
        let furthest = 0;
        for (const actor of actors.values()) {
          if (actor.seat === deps.mySeat()) continue;
          const candidate = tablePosition(actor.seat, serverNow);
          if (!candidate) continue;
          const distance = (candidate.x - local.x) ** 2 + (candidate.z - local.z) ** 2;
          if (distance > furthest) {
            other = candidate;
            furthest = distance;
          }
        }
      }
      const aim = centerTable ? tableAim(eye, { x: 0, y: 1.11, z: 0 })
        : other ? tableAim(eye, { x: other.x, y: 1.11, z: other.z }) : center;
      const yaw = tableYaw(aim.yaw, center.yaw);
      const lastAim = !centerTable && !other && sameChair
        ? { yaw: previous.centerTable ? previous.goalYaw : previous.yaw, pitch: previous.centerTable ? previous.goalPitch : previous.pitch }
        : null;
      tableView = { seat: local.slot, mode: table.mode, center: center.yaw, centerTable,
        focus: table.focus, focusAt: table.focusAt,
        yaw: sameChair ? previous.yaw : yaw, pitch: sameChair ? previous.pitch : aim.pitch,
        goalYaw: lastAim?.yaw ?? yaw, goalPitch: lastAim?.pitch ?? aim.pitch,
        horizontalFov: previous?.horizontalFov ?? TABLE_EYE_FOV, panning: false,
        following: false, voiceAt: previous?.voiceAt ?? 0, turnedAt: previous?.turnedAt ?? 0,
        touchedAt: sameChair && !centerTable ? serverNow : previous?.touchedAt ?? 0 };
    }
    if (tableView === null) return;
    const voice = table.voice;
    if (voice && !immediate && film === null && table.mode === "eye" && !centerTable && voice.at !== tableView.voiceAt
      && serverNow - voice.at < SPEECH_MS && serverNow - tableView.turnedAt >= VOICE_TURN_GAP_MS && serverNow - tableView.touchedAt >= VOICE_TOUCH_HOLD_MS) {
      const speaker = tablePosition(voice.seat, serverNow);
      if (speaker && speaker.slot !== local.slot) {
        const toward = tableAim(eye, { x: speaker.x, y: 1.11, z: speaker.z }).yaw;
        const delta = Math.atan2(Math.sin(toward - tableView.yaw), Math.cos(toward - tableView.yaw));
        // 정면까지 돌지 않는다. 절반만 돌되 말한 사람이 화면 안에는 들어오게 한다.
        const rest = Math.min(Math.abs(delta) * 0.5, tableView.horizontalFov * 0.3) * Math.sign(delta);
        tableView.goalYaw = tableYaw(tableView.yaw + delta - rest, tableView.center);
        tableView.panning = false;
        tableView.following = true;
        tableView.turnedAt = serverNow;
      }
      tableView.voiceAt = voice.at;
    }
    const blend = immediate ? 1 : 1 - Math.exp(-13 * dt);
    const shortStage = Math.min(1, Math.max(0, (115 - roomAbove) / 55));
    const framingFov = look?.frameAnswerSpeaker === true && table.mode === "eye" ? shortStage * Math.PI / 6 : 0;
    tableView.horizontalFov = mix(tableView.horizontalFov, TABLE_EYE_FOV + framingFov, blend);
    if (!tableView.panning) {
      let pitch = tableView.goalPitch;
      const actor = table.mode === "eye" && !centerTable && table.focus !== undefined ? actors.get(table.focus) : undefined;
      if (actor && actor.barSeat !== undefined && actor.barSeat !== local.slot && !actor.ghost && actor.exit === null) {
        pitch = Math.max(pitch, tableHeadPitch(eye, { ...actor.pos, y: actor.headY }, tableFramingWidth(size), roomAbove, tableView.horizontalFov));
      }
      tableView.yaw = mix(tableView.yaw, tableView.goalYaw, tableView.following && !immediate ? 1 - Math.exp(-5 * dt) : blend);
      tableView.pitch = mix(tableView.pitch, pitch, blend);
    }
    // 찍는 구도가 있어도 의자 시점은 계속 맞춰 둔다 — 구도가 끝나면 보던 방향으로 돌아온다.
    r.setTableView?.(film ?? (table.mode === "eye" ? eyeTableCamera(eye, tableView.yaw, tableView.pitch, tableView.horizontalFov) : WIDE_TABLE_CAMERA), offsetY);
  }

  function aimSeatedActor(
    a: Actor, at: { x: number; z: number }, point: number | undefined,
    target: V3 | null, dt: number, immediate: boolean,
  ): void {
    const dx = target ? target.x - at.x : 0;
    const dz = target ? target.z - at.z : 0;
    const direction = Math.atan2(dx, dz) - a.yaw;
    const yaw = target ? Math.atan2(Math.sin(direction), Math.cos(direction)) : 0;
    const pitch = target ? Math.atan2(1.32 - target.y, Math.hypot(dx, dz)) : 0;
    const blend = immediate ? 1 : 1 - Math.exp(-12 * dt);
    a.gazeYaw = mix(a.gazeYaw, Math.max(-1.08, Math.min(1.08, yaw)), blend);
    a.gazePitch = mix(a.gazePitch, Math.max(-0.18, Math.min(0.18, pitch)), blend);
    a.pointYaw = mix(a.pointYaw, target && point !== undefined ? Math.max(-1.33, Math.min(1.33, yaw)) : 0, blend);
    a.handle.setGaze?.(a.gazeYaw, a.gazePitch, a.pointYaw);
  }

  function drawFrame(r: WorldRenderer): void {
    const now = Date.now();
    const gapMs = now - lastFrameAt;
    const dt = Math.min(Math.max(gapMs / 1000, 0), MAX_DT);
    lastFrameAt = now;
    const sNow = deps.serverNow();
    const reduced = deps.reducedMotion();

    // 새 연결의 첫 프레임: 날아가지 않고 서버 위치에 바로 붙는다
    const epoch = store.currentEpoch();
    if (epoch !== lastEpoch) {
      lastEpoch = epoch;
      resync = true;
      tableView = null;
      own.reset(store.moveSeqOf(deps.mySeat()));
      clearAckTimer();
      clearRing(); // 알림 없이 거둔다 — 새 연결의 서버 위치가 진실이다
    } else {
      observeOwnMove(now);
    }
    // 내 캐릭터의 시각(결정 0085): 서버 시각 + 앞섬(OwnMoves.lead — 서버가 내 탭을 늦게 받은 만큼). 예측을 서버 구간으로 바꿀 때 뒤로 끌려가지 않게 한다.
    // 서 있으면(서버 구간이 끝났으면) 앞섬을 0 으로 되돌린다. 남의 캐릭터는 언제나 서버 시각 그대로다(결정 0059-4).
    own.settle(sNow, store.segOf(deps.mySeat()));
    const ownNow = sNow + own.lead();

    const night = compactBar ? look?.nightTable : undefined;
    for (const seat of store.takeEntered()) pendingEntered.add(seat);
    for (const seat of store.seats()) {
      if (night?.[seat] && !look?.seats[seat]?.ghost) continue;
      if (!actors.has(seat) && isShown(seat)) createActor(seat, now);
    }
    // 탈락 좌석의 이동 구간이 이미 빠졌어도, 마지막 위치에 먼지나 유령을 그린다.
    if (look !== null) {
      for (const [key, l] of Object.entries(look.seats)) {
        const seat = Number(key);
        if ((l.ghost || l.fadeAt !== undefined) && !actors.has(seat) && segFor(seat) !== undefined) createActor(seat, now);
      }
    }

    const gone: Actor[] = [];
    const walkingSeats = new Set<number>(); // 이번 프레임 걸은 좌석 — 동작이 끊긴 것으로 보아 재생 목록에서 뺀다
    const mySeat = deps.mySeat();
    const lightNow = look?.lighting ?? deps.lighting ?? "talk";
    const suspectTargets = deps.suspectTargets?.();
    const table: SceneLook["table"] = night !== undefined
      ? { mode: look?.table?.mode ?? "eye", centerTable: true }
      : compactBar ? look?.table : undefined;
    const localTable = table === undefined ? null : tablePosition(mySeat, sNow, "anchor");
    showNightRest(r, night === undefined ? null : look, night !== undefined && table?.mode === "eye" && localTable !== null ? mySeat : undefined);
    // 낮의 긴장 구간: 의자 시점 대신 정해진 구도로 찍는다(shots). 구도를 만들 수 없으면(좌석을 못 찾음) 의자 시점 그대로다.
    const shot = table?.shots === undefined ? null : shotNow(table.shots, sNow);
    const frame = size();
    const frameRect = deps.stageRect();
    const film = shot === null ? null : shotAt(shot, sNow, (seat) => tablePosition(seat, sNow, "execution"),
      { w: frame.w, h: Math.max(1, frameRect.bottom - frameRect.top) }, reduced);
    const reaction = table?.reactions === undefined ? null : reactionNow(table.reactions, sNow);
    const watched = reaction?.watch === true && reaction.seat !== undefined ? tablePosition(reaction.seat, sNow, "execution") : null;
    /** 카메라가 들어가 있는 사람. 그 사람의 몸은 팔만 그린다 */
    const eyeSeat = film !== null ? (shot?.frame.kind === "seat" ? shot.frame.seat : undefined)
      : table?.mode === "eye" && localTable !== null ? mySeat : undefined;
    // 동시 지목 공개: 가리킨 사람에서 지목된 사람까지 빛 선을 긋는다. 지목된 사람을 가까이 비추기 시작하면 걷는다.
    const beamShot = film !== null && shot !== null && (shot.frame.kind === "star" || shot.frame.kind === "seat") ? table?.shots?.[0] : undefined;
    if (beamShot !== undefined || beamsOn) {
      const age = beamShot === undefined ? 0 : Math.max(0, sNow - beamShot.at);
      const list = beamShot === undefined || look === null ? [] : [...actors.values()].flatMap((a) => {
        const target = look?.seats[a.seat]?.pointAt;
        const from = target === undefined ? null : tablePosition(a.seat, sNow, "execution");
        const to = target === undefined ? null : tablePosition(target, sNow, "execution");
        return from && to ? [{ from, to }] : [];
      });
      beamsOn = list.length > 0;
      r.setBeams?.(beamsOn ? list : null, reduced ? 1 : 1 - (1 - Math.min(1, age / 320)) ** 3, 0.85);
    }
    const voice = table?.voice;
    const voiceAge = voice === undefined ? Infinity : sNow - voice.at;
    const speakerPosition = voice && voiceAge >= -100 && voiceAge < 1800 ? tablePosition(voice.seat, sNow) : null;
    const chosen = table?.focus === undefined ? null : tablePosition(table.focus, sNow);
    const react = table?.focusAt !== undefined && sNow - table.focusAt >= -100 && sNow - table.focusAt < 1200;
    const viewer = localTable ? tableEyeAt(localTable) : null;
    const tableFurnished = compactBar && (table !== undefined || lightNow !== "trial");
    r.setTableScene?.(tableFurnished);
    for (const a of actors.values()) {
      const seatLook = look?.seats[a.seat];
      const resting = night?.[a.seat];
      if (resting && seatLook?.show && !seatLook.ghost) {
        // 숨겨 둔 낮 몸에는 움직임을 한 번 적용해 진행 중이던 동작을 끊는다.
        if (a.handle.root.visible) a.handle.update(0, now / 1000, true);
        a.handle.root.visible = false;
        a.pos = { x: resting.x, z: resting.z };
        a.headY = 1.58;
        a.seg = undefined;
        a.enter = a.exit = null;
        walkingSeats.add(a.seat);
        continue;
      }
      const server = segFor(a.seat);
      if ((server === undefined || !isShown(a.seat)) && a.exit === null) {
        beginExit(a.seat, now); // 구간이 없어졌다(snap 에서 빠짐) 또는 장면이 이 좌석을 그리지 않는다.
        if (!actors.has(a.seat)) continue; // 모션 줄이기면 바로 지워졌다
      }
      const wantGhost = seatLook?.ghost === true;
      const fadeAt = wantGhost ? undefined : seatLook?.fadeAt;
      const elapsedDust = fadeAt !== undefined && a.exit === null ? now - fadeAt
        : a.exit !== null && a.dusting && !wantGhost ? EXECUTION_DUST_MS : null;
      const wasDusting = a.dusting;
      a.dusting = elapsedDust !== null && elapsedDust >= 0;
      // 장면이 허용한 직업 의상. 장면에서 지정한 동안만 입고 걷히면 현재 무대 기본 의상으로 돌아온다.
      const costumeAllowed = look?.spectator ? wantGhost || seatLook?.unmasked === true : !wantGhost;
      const wantCostume = costumeAllowed ? (seatLook?.costume ?? null) : null;
      if (wantCostume !== a.costume) {
        if (wantCostume !== null) {
          a.handle.applyOutfit?.(wantCostume);
          cancelPrewarm(a);
          prewarmLater(a);
        } else {
          wear(a, a.look);
        }
        a.costume = wantCostume;
      }
      if (look?.spectator) {
        const ring = deps.spectatorRing?.(a.seat);
        setActorRing(a, ring === undefined ? null : ringKindAttr(ring));
      }
      const wantSceneDim = seatLook?.dim === true;
      if (wantSceneDim !== a.sceneDim) {
        a.sceneDim = wantSceneDim;
        refreshDim(a);
      }
      // 탈락자는 입고 있는 의상 위에 반투명 효과를 적용한다. 밝기는 조명 단계와 연결 상태를 따른다.
      const ghostTint = ghostTintOf(night !== undefined ? "nightGhost" : lightNow) * (a.dim ? 0.6 : 1);
      const ghostFlipped = wantGhost !== a.ghost;
      if (wantGhost && !a.ghost) {
        const start = reduced ? GHOST_SPRITE.opacity : 0;
        a.ghost = true;
        a.ghostAt = now;
        a.ghostTint = ghostTint;
        a.fadeOpacity = start;
        a.handle.setGhost?.(true, { opacity: start, tint: ghostTint, animalForm: true });
      } else if (!wantGhost && a.ghost) {
        a.ghost = false;
        a.fadeOpacity = 1;
        a.handle.setGhost?.(false);
      } else if (a.ghost && ghostTint !== a.ghostTint) {
        a.ghostTint = ghostTint;
        a.handle.setGhost?.(true, { tint: ghostTint, animalForm: true });
      }
      // 받은 의심 목록에 변화가 있을 때만 고깔을 배치한다. 유령 전환과 모션 줄이기는 즉시 반영한다.
      if (look !== null) syncNotes(a, wantGhost || a.dusting ? EMPTY_NOTES : (look.notes?.[a.seat] ?? EMPTY_NOTES), reduced || ghostFlipped || a.dusting);
      // 손가락 자세: 지목 중인 좌석만 유지하고, 풀리면 평소 자세로 돌아온다
      const pointAt = seatLook?.pointAt;
      if ((pointAt !== undefined) !== a.pointing) {
        a.pointing = pointAt !== undefined;
        a.handle.holdPose?.(a.pointing ? "point" : null);
      }
      // 그릴 구간: 내 자리는 예측 중이면 예측, 남은 언제나 서버 구간(결정 0059-4). 그릴 시각: 내 자리는 앞섬을 더한 ownNow, 남은 서버 시각
      const eff = a.exit !== null || server === undefined ? undefined : a.seat === mySeat ? own.effective(server) : server;
      const segNow = a.seat === mySeat ? ownNow : sNow;
      const live = eff === undefined ? null : positionAt(eff, segNow);
      if (eff !== undefined && eff !== a.seg) {
        // 구간이 바뀌었다: 새 구간이 직전 프레임에도 이어졌다면 있었을 자리와 지금 그린 자리의 차이를 잡는다(한 프레임 걸음은 차이가 아니다)
        const was = positionAt(eff, segNow - Math.max(gapMs, 0));
        const ox = a.pos.x - was.x;
        const oz = a.pos.z - was.z;
        const far = ox * ox + oz * oz > BLEND_SNAP_DIST * BLEND_SNAP_DIST;
        a.off = resync || reduced || far ? { x: 0, z: 0 } : { x: ox, z: oz };
        a.offAt = now;
      }
      if (eff !== undefined || a.exit !== null) a.seg = eff;
      if (resync || reduced) a.off = { x: 0, z: 0 };
      const keep = live === null ? 0 : blendRemaining(now - a.offAt);
      const at = live === null ? a.pos : { x: live.x + a.off.x * keep, z: live.z + a.off.z * keep };
      const dx = at.x - a.pos.x;
      const dz = at.z - a.pos.z;
      const moving = !resync && dx * dx + dz * dz > MOVE_EPS * MOVE_EPS;
      a.barSeat = compactBar && (!wantGhost || table !== undefined) ? barSeatAt(at) : undefined;
      const posed = a.barSeat !== undefined && !moving;
      const aim = pointAt ?? emotePlaying.find((p) => p.seat === a.seat && p.until > now)?.target;
      if (moving) walkingSeats.add(a.seat);
      // 방향: 걷는 선분의 방향으로 짧은 쪽으로 돌되 한 프레임에 YAW_TURN_RATE × dt 까지만(모션 줄이기면 바로). 복귀 프레임은 건드리지 않는다
      if (resync) {
        a.yawGoal = null;
        if (a.barSeat !== undefined) {
          a.yaw = tableFurnished ? Math.atan2(-at.x, -at.z) : barSeatYaw(a.barSeat);
          a.handle.setYaw(a.yaw);
        }
      } else {
        const target = eff === undefined ? null : travelYaw(eff, segNow);
        if (target !== null) a.yawGoal = target;
        else {
          // 서 있는 채 가리킨다: 대상 쪽을 본다(걷는 중에는 걷는 방향이 먼저)
          const tp = aim === undefined ? undefined : actors.get(aim)?.pos;
          if (posed && tableFurnished) a.yawGoal = Math.atan2(-at.x, -at.z);
          else if (tp !== undefined && (tp.x !== at.x || tp.z !== at.z)) a.yawGoal = Math.atan2(tp.x - at.x, tp.z - at.z);
          else if (a.barSeat !== undefined) a.yawGoal = barSeatYaw(a.barSeat);
        }
        if (a.yawGoal !== null) {
          const next = reduced ? a.yawGoal : stepYaw(a.yaw, a.yawGoal, dt);
          if (next !== a.yaw) {
            a.yaw = next;
            a.handle.setYaw(a.yaw);
          }
        }
      }
      a.pos = { x: at.x, z: at.z };
      const eyeView = film !== null || eyeSeat !== undefined;
      const ownSpectatorBody = wantGhost || (look?.spectator === true && seatLook?.fadeAt !== undefined);
      a.handle.root.visible = !(a.seat === eyeSeat && a.seat === mySeat && ownSpectatorBody);
      a.handle.setHeadDensity?.(posed && eyeView ? "close" : "world");
      a.handle.setSeated?.(posed, posed && a.seat === eyeSeat);
      a.handle.setExpressive?.(!reduced);
      a.handle.setMood?.(a.ghost ? "base" : faceOf(reaction, a.seat));
      const picked = aim === undefined ? null : tablePosition(aim, sNow);
      let headTarget: V3 | null = null;
      if (posed && tableFurnished) {
        if (picked) headTarget = { ...picked, y: 1.32 };
        else if (watched && a.seat !== reaction?.seat) headTarget = { ...watched, y: 1.32 };
        else if (chosen && a.seat === mySeat) headTarget = { ...chosen, y: 1.32 };
        else if (react && a.seat === table?.focus) headTarget = viewer;
        else if (speakerPosition && voice) {
          const delay = 75 + ((a.barSeat ?? 0) * 43) % 156;
          if (a.seat === voice.seat) headTarget = a.seat === mySeat ? null : viewer;
          else if (reduced || voiceAge >= delay) headTarget = voice.seat === mySeat && viewer ? viewer : { ...speakerPosition, y: 1.32 };
        }
      }
      aimSeatedActor(a, at, picked ? aim : undefined, headTarget, dt, reduced || resync || !posed || !tableFurnished);

      // 등장·퇴장 연출: 크기·높이는 캐릭터에, 불투명도는 이름표에
      let scale = 1;
      let lift = 0;
      let alpha = 1;
      if (a.exit !== null) {
        const p = Math.min(1, (now - a.exit) / EXIT_MS);
        scale = 1 - (1 - ENTER_SCALE) * p;
        alpha = 1 - p;
        if (p >= 1) gone.push(a);
      } else if (a.enter !== null) {
        const p = Math.min(1, (now - a.enter) / ENTER_MS);
        const e = easeOut(p);
        scale = ENTER_SCALE + (1 - ENTER_SCALE) * e;
        lift = ENTER_LIFT * (1 - e);
        alpha = e;
        if (p >= 1) a.enter = null;
      }
      if (a.dusting && elapsedDust !== null) alpha = Math.min(alpha, reduced ? 0 : Math.max(0, 1 - elapsedDust / 720));
      // 관전자 유령과 쉬었다 합류한 결과 화면의 반투명 좌석은 별도로 처리한다.
      const ghostIn = a.ghost ? (reduced ? GHOST_SPRITE.opacity : GHOST_SPRITE.opacity * Math.min(1, (now - a.ghostAt) / GHOST_SPRITE.inMs)) : 1;
      const bodyFade = Math.min(ghostIn, seatLook?.opacity ?? 1);
      if (bodyFade !== a.fadeOpacity) {
        a.fadeOpacity = bodyFade;
        a.handle.setOpacity?.(bodyFade, seatLook?.opacity !== undefined || bodyFade === 1);
      }
      const standY = look === null ? 0 : compactBar ? (at.x * at.x + at.z * at.z <= BAR_STAGE_RADIUS ** 2 ? BAR_STAGE_HEIGHT : 0) : stageLiftY(at, mapId);
      const baseY = posed ? BAR_SEAT_HEIGHT - 0.30 : standY;
      const y = lift + baseY + (a.ghost ? ghostFloatY(now / 1000, reduced) : 0);
      a.handle.root.scale.setScalar(a.base * scale);
      a.handle.root.position.set(at.x, y, at.z);
      if (a.notes !== null && a.notes.length > 0) {
        const from = film?.position ?? viewer;
        a.handle.setNoteView?.(eyeView && from ? Math.atan2(from.x - at.x, from.z - at.z) - a.yaw : undefined);
      }
      const suspectOutline = a.exit === null && !wantGhost && !a.dusting && suspectTargets?.has(a.seat) ? (reduced ? "fixed" : "pulse") : null;
      if (suspectOutline !== a.suspectOutline) {
        a.suspectOutline = suspectOutline;
        a.handle.setPickMark?.(suspectOutline !== null, { color: NOTE_COLORS.outline, animate: suspectOutline === "pulse", pulseOutline: true });
      }
      a.headY = y + a.handle.update(dt, now / 1000, moving).headY * scale;
      if (a.dusting || wasDusting) a.handle.setExecutionDust?.(a.dusting ? elapsedDust : null, reduced);
      a.tagAlpha = alpha === 1 ? "1" : String(Math.round(alpha * 1000) / 1000);
    }

    // 카메라: 기본은 내 캐릭터를 따라간다(한계 상자 안에서). 장면이 고정이면 모이는 자리 구도로 옮긴 뒤 움직이지 않는다(UI-SPEC 카메라 표)
    const s = size();
    const rect = deps.stageRect();
    const turnTagLayout = table?.mode === "eye" ? deps.getTurnTagLayout?.() : undefined;
    // Keep the extra room through a vote even if the participant dock changes height.
    const desktopTurn = turnTagLayout !== undefined && s.w >= 720 && s.h >= 650;
    const nameRoom = desktopTurn ? 40 : s.w <= 430 && table?.mode === "eye" && look?.spreadTableTags === true
      ? Math.min(18, Math.max(0, (rect.bottom - rect.top - 120) * 0.2)) : 0;
    const stageOff = stageOffsetY(s.h, rect.top, rect.bottom) - nameRoom;
    const camLook = look?.camera;
    const compactFixed = compactBar && camLook?.mode === "fixed" && camLook.barSeats === true;
    const lobby = compactBar && look === null;
    const rig = compactFixed ? BAR_TABLE_CAMERA : lobby ? BAR_LOBBY_CAMERA : compactBar && camLook?.mode !== "fixed" ? BAR_WALK_CAMERA : DEFAULT_CAMERA;
    let offsetGoal = stageOff;
    let blending = false;
    if (camLook !== undefined && camLook.mode === "fixed") {
      // zoomMs 가 있는 구도(판결 순간 느린 확대, 09.1.1-13): 위치·세로 오프셋·줌이 모두 그 시간에 ease-in-out 으로 같이 간다. 모션 줄이기는 줌 없이 1 을 지킨다
      const slow = camLook.zoomMs !== undefined;
      const wantedZoom = slow && reduced ? 1 : camLook.zoom;
      const goalZoom = compactFixed ? barTableZoom(rect, s, wantedZoom) : wantedZoom;
      const g = compactFixed
        ? { target: camLook.target, offsetY: stageOff }
        : gatherView(rect, s, { ghost: look?.seats[deps.mySeat()]?.ghost === true, zoom: goalZoom });
      offsetGoal = g.offsetY;
      if (fixed === null || fixed.zoom !== goalZoom) {
        const here = cam ?? DEFAULT_TARGET;
        fixed = { zoom: goalZoom, start: now, from: { x: here.x, z: here.z, off: offsetCur ?? stageOff, zoom: zoomCur } };
      }
      // 모션 줄이기·재접속 첫 프레임은 블렌드를 끝난 것으로 만든다(다음 프레임에 처음 값으로 되돌아가 다시 시작하지 않게)
      if (reduced || resync) fixed.start = Number.NEGATIVE_INFINITY;
      const p = Math.min(1, (now - fixed.start) / (camLook.zoomMs ?? CAM_SLOW_MS));
      const e = slow ? easeInOut(p) : easeOut(p);
      cam = { x: mix(fixed.from.x, g.target.x, e), z: mix(fixed.from.z, g.target.z, e) };
      zoomCur = mix(fixed.from.zoom, goalZoom, e);
      if (p < 1) {
        blending = true;
        offsetCur = mix(fixed.from.off, g.offsetY, e);
        offsetTarget = g.offsetY;
        offsetFrom = offsetCur;
        offsetStart = now;
      }
    } else {
      if (fixed !== null) {
        fixed = null;
        zoomBackFrom = zoomCur;
        zoomBackStart = now;
      }
      const mine = actors.get(deps.mySeat());
      const position = mine?.pos ?? DEFAULT_TARGET;
      const goal = lobby ? lobbyTarget(position, s, rect.bottom - rect.top) : compactBar
        ? clampTarget({ x: position.x * BAR_FOLLOW_SHARE, z: position.z * BAR_FOLLOW_SHARE }, barPan)
        : clampTarget(position, PAN_BOX);
      cam = cam === null || resync ? goal : followStep(cam, goal, dt * 1000, reduced);
      if (zoomCur !== 1) zoomCur = mix(zoomBackFrom, 1, reduced || resync ? 1 : easeOut(Math.min(1, (now - zoomBackStart) / CAM_SLOW_MS)));
    }

    // 스테이지 사각형이 바뀌면(패널 높이·헤더) 장면을 dur-fast 에 걸쳐 옮긴다
    if (!blending) {
      if (offsetCur === null || resync || reduced) {
        offsetCur = offsetGoal;
        offsetTarget = offsetGoal;
      } else {
        if (offsetGoal !== offsetTarget) {
          offsetFrom = offsetCur;
          offsetTarget = offsetGoal;
          offsetStart = now;
        }
        const p = Math.min(1, (now - offsetStart) / RESIZE_SETTLE_MS);
        offsetCur = offsetFrom + (offsetTarget - offsetFrom) * p;
      }
    }
    offsetCur ??= offsetGoal;
    r.setView(cam, offsetCur, rig);
    aimTable(r, table, localTable, sNow, dt, reduced || resync, offsetCur, s, s.h / 2 - offsetCur - rect.top, film);
    if (zoomCur !== zoomSent) {
      zoomSent = zoomCur;
      r.setZoom?.(zoomCur);
      deps.onZoom?.(Math.round(zoomCur * 1000) / 1000);
    }
    if (deps.onCamera !== undefined) {
      const mode = fixed !== null || tableView !== null || film !== null ? "fixed" : "follow";
      const scale = Math.round(zoomCur * cameraScale(s, rig) * 100) / 100;
      const projection = film?.mode ?? tableView?.mode;
      const key = `${mode}|${scale}|${projection ?? ""}`;
      if (key !== cameraSent) {
        cameraSent = key;
        deps.onCamera({ mode, scale, ...(projection ? { projection } : {}) });
      }
    }

    // 단계 조명·긴장: 바뀐 때만 렌더러에 보낸다. 장면이 없으면 부팅 때 정한 조명(로비·성능 스파이크)
    const wantLight = look?.lighting ?? deps.lighting ?? "talk";
    if (wantLight !== lightSent || (reduced && !lightReduced)) {
      lightSent = wantLight;
      r.setLighting(wantLight, reduced || resync ? 0 : LIGHT_BLEND_SEC);
    }
    lightReduced = reduced;
    const tension = look?.tension ?? 0;
    const focusPos = tension > 0 && look?.focusSeat !== undefined ? actors.get(look.focusSeat)?.pos : undefined;
    const nextTensionKey = tension === 0 ? "0" : `${tension}|${focusPos === undefined ? "-" : `${focusPos.x.toFixed(2)},${focusPos.z.toFixed(2)}`}`;
    if (nextTensionKey !== tensionKey) {
      tensionKey = nextTensionKey;
      r.setTension?.(tension, focusPos === undefined ? undefined : { x: focusPos.x, z: focusPos.z });
    }

    updatePin(r, dt * 1000, sNow, reduced);

    // 내 캐릭터 빛(NIGHT-07): nightCitizen 조명에서만 내 캐릭터 위로 따라가고, 다른 단계에서는 기본 자리(세기는 조명 단계가 0 으로 만든다).
    // 광원은 렌더러가 처음부터 갖고 있다 — 여기서 만들거나 지우지 않는다(Pitfall 7)
    const selfAt = wantLight === "nightCitizen" ? (actors.get(deps.mySeat())?.pos ?? null) : null;
    const nextSelfKey = selfAt === null ? "-" : `${selfAt.x.toFixed(3)},${selfAt.z.toFixed(3)}`;
    if (nextSelfKey !== selfLightKey) {
      selfLightKey = nextSelfKey;
      r.setSelfLight?.(selfAt === null ? null : { x: selfAt.x, z: selfAt.z });
    }
    // 분필 윤곽(MORN-01): 서버가 공개한 자리가 있으면 바닥에 그 자리 그대로. 없으면 숨김. 렌더러에 setChalk 가 없으면(가짜 렌더러) 건너뛴다.
    // 같은 연결에서 새로 나타나면 dur-slow(800ms) 동안 0 → 0.85 로 그려진다. 모션 줄이기·첫 장면(재접속)은 바로 0.85 (UI-SPEC 262행, E5 #29)
    const chalk = look?.chalk ?? null;
    const nextChalkPos = chalk === null ? "-" : `${chalk.x.toFixed(3)},${chalk.z.toFixed(3)}`;
    if (nextChalkPos !== chalkPos) {
      chalkPos = nextChalkPos;
      chalkDrawFrom = chalk !== null && !reduced && chalkSawNone ? now : null;
    }
    if (look !== null && chalk === null) chalkSawNone = true;
    if (chalkDrawFrom !== null && now - chalkDrawFrom >= CHALK_DRAW_MS) chalkDrawFrom = null;
    const chalkOpacity = chalkDrawFrom === null ? CHALK_FULL : CHALK_FULL * Math.max(0, Math.min(1, (now - chalkDrawFrom) / CHALK_DRAW_MS));
    const nextChalkKey = chalk === null ? "-" : `${chalkPos}|${chalkOpacity.toFixed(3)}`;
    if (nextChalkKey !== chalkKey) {
      chalkKey = nextChalkKey;
      r.setChalk?.(chalk === null ? null : { x: chalk.x, z: chalk.z }, chalkOpacity);
    }

    if (s.w !== seenSize.w || s.h !== seenSize.h) {
      seenSize = s;
      if (resizeTimer !== null) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resizeTimer = null;
        if (disposed || renderer === null) return;
        renderer.resize(seenSize.w, seenSize.h);
      }, RESIZE_DEBOUNCE_MS);
    }

    updateRing(r, now, ownNow);
    updateCue(r, now);

    // 소실·재생성·포기 중에는 GL 을 그리지 않는다(이름표와 서버 위치 갱신은 계속한다)
    const timed = deps.onFrame !== undefined;
    let renderMs = 0;
    let tagsMs = 0;
    if (status.status === "loading" || status.status === "ready") {
      const a = timed ? performance.now() : 0;
      r.render();
      if (timed) renderMs = performance.now() - a;
    }
    const b = timed ? performance.now() : 0;
    writeTags(r, s.w, rect, compactFixed, film?.mode ?? tableView?.mode, eyeSeat, speakerPosition ? voice?.seat : undefined, turnTagLayout);
    placeSpeech(r, s.w, rect, voice, voiceAge, reduced);
    if (timed) tagsMs = performance.now() - b;
    if (deps.onProject !== undefined) deps.onProject(projectGround(r), now);
    for (const a of gone) {
      removeActor(a);
      if (a.tag !== null) {
        a.tag.style.opacity = "0";
      }
    }
    emitGhosts();
    emitCostumes();
    sweepEmotes(Date.now(), walkingSeats);
    resync = false;
    lastDrawAt = now;

    if (status.status === "loading" && store.isReady()) dispatch({ t: "ready" });
    if (status.status === "ready") degrade.frame(gapMs);
    deps.onFrame?.({ renderMs, tagsMs });
  }

  /** 바닥점 투영 함수 — renderer.project 를 감싼다(y = 0). 유한하지 않은 값은 null */
  function projectGround(r: WorldRenderer): (x: number, z: number) => { sx: number; sy: number } | null {
    return (x, z) => {
      const p = r.project({ x, y: 0, z });
      return Number.isFinite(p.sx) && Number.isFinite(p.sy) ? { sx: p.sx, sy: p.sy } : null;
    };
  }

  /**
   * 이름표: 투영 좌표를 장치 픽셀에 반올림하고, 작은 화면의 고정 좌석만 겹치면 가까운 세로 여백을 쓴다. 내 이름표가 맨 위, 나머지는 발끝 화면 y 가
   * 큰 쪽이 위이고, 다른 이름표와 겹친 것 가운데 맨 앞 하나에만 래퍼 data-front="true" 를 붙인다(면이 overlay-ink-strong).
   */
  /** 마지막으로 말한 한 사람의 말풍선을 머리 옆, 화면 가운데 쪽에 둔다(결정 0138). 이름표의 크기와 자리에는 끼어들지 않는다. */
  function placeSpeech(
    r: WorldRenderer, width: number, stage: { top: number; bottom: number }, voice: { seat: number; at: number } | undefined, age: number, reduced: boolean,
  ): void {
    if (voice === undefined) return;
    const bubble = tagLayer.querySelector<HTMLElement>("[data-speech-seat]");
    if (bubble === null) return;
    const actor = actors.get(voice.seat);
    const top = actor && !actor.ghost && actor.exit === null && age < SPEECH_MS ? r.project({ x: actor.pos.x, y: actor.headY, z: actor.pos.z }) : null;
    if (!actor || top === null || top.visible === false || top.sx < 0 || top.sx > width) {
      bubble.style.visibility = "hidden";
      return;
    }
    const chin = r.project({ x: actor.pos.x, y: actor.headY - 0.5, z: actor.pos.z });
    const face = Math.max(24, Math.abs(chin.sy - top.sy));
    const toRight = top.sx < width / 2;
    const w = bubble.offsetWidth;
    const h = bubble.offsetHeight;
    const beside = toRight ? top.sx + face * 0.75 : top.sx - face * 0.75 - w;
    const fits = beside >= 8 && beside + w <= width - 8;
    // 옆에 자리가 없으면 얼굴을 덮지 않고 턱 아래에 둔다
    const x = fits ? beside : Math.min(Math.max(top.sx - w / 2, 8), Math.max(8, width - w - 8));
    const y = Math.min(Math.max(fits ? top.sy + face / 2 - h / 2 : top.sy + face * 1.35 + 6, stage.top + 8), Math.max(stage.top + 8, stage.bottom - h - 8));
    bubble.dataset.side = !fits ? "below" : toRight ? "right" : "left";
    bubble.style.setProperty("--tail-x", `${Math.round(Math.min(Math.max(top.sx - x, 14), w - 14))}px`);
    bubble.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    bubble.style.opacity = reduced ? "1" : String(Math.max(0, Math.min(1, age / 140, (SPEECH_MS - age) / 260)));
    bubble.style.visibility = "visible";
  }

  function writeTags(
    r: WorldRenderer, width: number, stage: { top: number; bottom: number }, compactFixed: boolean,
    tableMode?: TableCamera["mode"], eyeSeat?: number, speaker?: number, turnTagLayout?: TurnTagLayout,
  ): void {
    const dpr = (typeof window !== "undefined" && window.devicePixelRatio) || 1;
    const snap = (v: number): number => Math.round(v * dpr) / dpr;
    const mine = deps.mySeat();
    /** 사람 사이에서 본다: 내 의자 시점이거나 긴장 구간의 구도 */
    const near = tableMode === "eye" || tableMode === "shot";
    const spaceTableTags = near && width <= 430 && look?.spreadTableTags === true;
    const live: Actor[] = [];
    for (const a of actors.values()) {
      if (a.tag === null || !a.tag.isConnected) {
        a.tag = tagLayer.querySelector<HTMLElement>(`[data-seat="${a.seat}"]`);
        a.tagSize = null;
      }
      if (a.tag === null) continue;
      // 크기 읽기는 쓰기보다 먼저 모아 한 번에 한다(레이아웃 강제를 한 번으로)
      a.tagSize ??= { w: a.tag.offsetWidth, h: a.tag.offsetHeight };
      live.push(a);
    }
    let boxes: TagBox[] = [];
    const compactSeats = new Set<number>();
    const lobbyEdgeSeats = new Set<number>();
    let tableCenterX: number | undefined;
    for (const a of live) {
      const tag = a.tag;
      if (tag === null) continue;
      const feet = r.project({ x: a.pos.x, y: 0, z: a.pos.z });
      const tagFoot = tableMode !== undefined || a.barSeat === undefined ? undefined : barNameTagFoot(a.pos, a.barSeat);
      const anchor = r.project(tagFoot ?? { x: a.pos.x, y: a.headY, z: a.pos.z });
      const margin = spaceTableTags ? 0 : 12;
      const hidden = tableMode !== undefined && (
        (near && a.seat === eyeSeat) || anchor.visible === false || anchor.sx < margin || anchor.sx > width - margin
        || anchor.sy >= stage.bottom
      );
      if (hidden) {
        if (tag.style.visibility !== "hidden") tag.style.visibility = "hidden";
        continue;
      }
      const w = a.tagSize?.w || NAMETAG_MAX_W;
      const framed = (compactFixed || tableMode !== undefined) && !a.ghost && a.exit === null;
      const avoidTurnUi = framed && near && turnTagLayout !== undefined;
      // 긴 이름이 화면에서 잘리거나 맞은편 이름표를 덮지 않게 각자의 반폭에 둔다.
      const half = width / 2;
      const gutter = Math.min(w / 2 + 12, half);
      const ownHalf = tableMode === undefined && a.barSeat !== undefined && gutter * 2 <= half;
      const lane = ownHalf && anchor.sx >= half ? half : 0;
      const laneWidth = ownHalf ? half : width;
      let tagX = anchor.sx;
      if (!avoidTurnUi && near && a.notes && a.notes.length > 0 && anchor.sy - NAMETAG_GAP < stage.top + 45) {
        // 고깔 위가 헤더에 가까우면 이웃 얼굴이 적은 탁자 바깥 쪽을 우선한다.
        tableCenterX ??= r.project({ x: 0, y: BAR_SEAT_HEIGHT, z: 0 }).sx;
        const step = (anchor.sx < tableCenterX ? -1 : 1) * (w / 2 + 28);
        const outside = anchor.sx + step;
        tagX = outside >= gutter && outside <= width - gutter ? outside : anchor.sx - step;
      }
      // 대기실에서 화면 안에 보이는 사람의 긴 이름표만 가장자리 안으로 당긴다.
      const visibleLobbyHead = compactBar && look === null && !a.ghost && a.exit === null
        && anchor.visible !== false && anchor.sx >= 0 && anchor.sx <= width
        && anchor.sy >= stage.top && anchor.sy <= stage.bottom;
      const lobbyGutter = Math.min(w / 2 + 4, half);
      let x = snap(framed ? Math.min(lane + laneWidth - gutter, Math.max(lane + gutter, tagX))
        : visibleLobbyHead ? Math.min(width - lobbyGutter, Math.max(lobbyGutter, tagX)) : tagX);
      if (visibleLobbyHead && a.seat !== mine && x !== snap(tagX)) lobbyEdgeSeats.add(a.seat);
      let bottom = snap(framed && !avoidTurnUi
        ? Math.min(stage.bottom - 11, Math.max(stage.top + 45, anchor.sy - NAMETAG_GAP))
        : anchor.sy - NAMETAG_GAP);
      // 발밑 고리: 이름표(WorldStage)가 data-ring-kind 로 알린 종류를 캐릭터에 옮긴다(바뀔 때만)
      const kind = look?.nightTable?.[a.seat] && !a.ghost ? null : tag.getAttribute("data-ring-kind");
      setActorRing(a, kind);
      if (avoidTurnUi) {
        const placement = placeTurnTag(x, Math.min(bottom, stage.bottom - 11), w, a.tagSize?.h || NAMETAG_H, gutter, width, turnTagLayout);
        if (placement === undefined) {
          if (tag.style.visibility !== "hidden") tag.style.visibility = "hidden";
          continue;
        }
        x = snap(placement.x);
        bottom = snap(placement.bottom);
      }
      if (tag.style.visibility !== "") tag.style.visibility = "";
      if (compactFixed && tableMode === undefined && framed && a.barSeat !== undefined) compactSeats.add(a.seat);
      if (tag.style.opacity !== a.tagAlpha) tag.style.opacity = a.tagAlpha;
      boxes.push({ seat: a.seat, me: a.seat === mine, ghost: a.ghost, lead: tag.hasAttribute("data-lead"), turn: tag.hasAttribute("data-turn"), foot: feet.sy, x, bottom, w });
    }
    const bySeat = new Map(live.map((a) => [a.seat, a]));
    if (spaceTableTags && boxes.length > 1) {
      const focus = look?.table?.focus;
      boxes = spaceCompactTags(boxes, snap(stage.top + 29), snap(stage.bottom - 11), {
        center: width / 2,
        ...(focus === undefined ? {} : { focus }),
        ...(speaker === undefined ? {} : { speaker }),
      });
    } else if (compactSeats.size > 1 && width <= 430) {
      const spaced = spaceCompactTags(
        boxes.filter(box => compactSeats.has(box.seat)), snap(stage.top + 45), snap(stage.bottom - 11),
      );
      const adjusted = new Map(spaced.map(box => [box.seat, box]));
      boxes = boxes.map(box => adjusted.get(box.seat) ?? box);
    } else if (lobbyEdgeSeats.size > 0) {
      // 좌우 보정으로 이름표가 부딪히면 이동한 것만 기존 여백에 한 줄 띄운다.
      const spaced = spaceCompactTags(
        boxes.filter(box => lobbyEdgeSeats.has(box.seat)), snap(stage.top + 29), snap(stage.bottom - 11),
        undefined, boxes.filter(box => !lobbyEdgeSeats.has(box.seat)),
      );
      const adjusted = new Map(spaced.map(box => [box.seat, box]));
      boxes = boxes.map(box => adjusted.get(box.seat) ?? box);
    }
    for (const { seat, x, bottom } of boxes) {
      const actor = bySeat.get(seat);
      if (!actor?.tag) continue;
      const style = `translate(${x}px, ${bottom}px) translate(-50%, -100%)`;
      if (style !== actor.tagStyle) {
        actor.tagStyle = style;
        actor.tag.style.transform = style;
      }
    }
    if (near) {
      const focus = look?.table?.focus;
      const priority = (box: TagBox): number => box.seat === focus ? 0 : box.seat === speaker || box.turn ? 1 : 2;
      const ordered = boxes.sort((a, b) => priority(a) - priority(b) || Math.abs(a.x - width / 2) - Math.abs(b.x - width / 2));
      boxes = [];
      for (const box of ordered) {
        const overlaps = boxes.some(other => eyeTagsOverlap(box, other));
        const tag = bySeat.get(box.seat)?.tag;
        if (overlaps && tag) tag.style.visibility = "hidden";
        else boxes.push(box);
      }
    }
    for (const { seat, z, front } of rankTags(boxes)) {
      const a = bySeat.get(seat);
      if (a === undefined || a.tag === null) continue;
      const zs = String(z);
      if (a.tagZ !== zs) {
        a.tagZ = zs;
        a.tag.style.zIndex = zs;
      }
      if (a.tagFront !== front) {
        a.tagFront = front;
        if (front) a.tag.setAttribute("data-front", "true");
        else a.tag.removeAttribute("data-front");
      }
    }
  }

  // ---------- 입력 ----------

  function suspectAt(clientX: number, clientY: number): number | null {
    if (disposed || renderer === null || inputBlocked(status)) return null;
    const targets = deps.suspectTargets?.();
    if (!targets?.size) return null;
    const rect = host.getBoundingClientRect();
    const seat = renderer.bodyAt?.(clientX - rect.left, clientY - rect.top);
    const actor = seat == null ? undefined : actors.get(seat);
    return actor && actor.exit === null && !actor.ghost && targets.has(actor.seat) ? actor.seat : null;
  }

  function tableSeatAt(clientX: number, clientY: number): number | null {
    if (disposed || renderer === null || tableView === null || look?.table === undefined || look.nightTable !== undefined || inputBlocked(status)) return null;
    const rect = host.getBoundingClientRect();
    const seat = renderer.bodyAt?.(clientX - rect.left, clientY - rect.top);
    if (seat == null || seat === deps.mySeat() || !tablePosition(seat, deps.serverNow())) return null;
    const actor = actors.get(seat);
    return actor && actor.exit === null && !actor.ghost ? seat : null;
  }

  function panTable(deltaX: number): void {
    if (disposed || tableView?.mode !== "eye" || look?.table?.mode !== "eye" || look.table.centerTable || look.table.executionFocus || look.nightTable !== undefined || inputBlocked(status) || !Number.isFinite(deltaX)) return;
    tableView.yaw = tableYaw(tableView.yaw - deltaX * 0.0047, tableView.center);
    tableView.panning = true;
    tableView.touchedAt = deps.serverNow();
  }

  function tap(clientX: number, clientY: number): { x: number; z: number } | null {
    if (disposed || renderer === null || inputBlocked(status)) return null;
    if (!gate.accept(Date.now())) return null;
    const rect = host.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const at = renderer.groundAt(sx, sy);
    return startWalk(renderer, at.x, at.z);
  }

  function walkTo(x: number, z: number): { x: number; z: number } | null {
    if (disposed || renderer === null || inputBlocked(status)) return null;
    if (!gate.accept(Date.now())) return null;
    return startWalk(renderer, x, z);
  }

  /** 탭과 표지 걷기가 함께 쓰는 부분: 손짓·이전 링을 거두고 목적지 링을 바로 띄운다 */
  function startWalk(r: WorldRenderer, x: number, z: number): { x: number; z: number } {
    hideCue();
    writeCueKey();
    clearRing();
    const here = { x, z };
    ring = { at: here, target: here, from: null, to: null, slideStart: 0, acked: false, endsAt: 0, fadeStart: null };
    r.setMarker("ring", here, 1, 1);
    deps.onRing?.(here);
    return { x, z };
  }

  function notifyMoveSent(at: number, dest?: { x: number; z: number }): void {
    if (dest === undefined) {
      // 예측 없이 서버 구간만 따른다(성능 스파이크가 move 를 먼저 넣고 부른다): 이미 있는 내 구간으로 링을 바로 맞춘다
      const mineSeg = store.segOf(deps.mySeat());
      if (ring !== null && !ring.acked && mineSeg !== undefined) ackRing(ring, mineSeg, Date.now());
      return;
    }
    // 예측은 화면에 그리던 자리에서 잇는다: 내 캐릭터의 시각(탭 시각 + 앞섬)에 출발한다. 걷는 중 다시 탭해도 서버가 만들 구간과 출발점이 같다
    own.sent(predictSegment(own.effective(store.segOf(deps.mySeat())), dest, at + own.lead(), map));
    clearAckTimer();
    ackTimer = setTimeout(() => {
      ackTimer = null;
      if (disposed) return;
      observeOwnMove(Date.now()); // 숨은 탭에서도 이미 온 응답을 센다
      const r = own.expire();
      if (!r.cleared) return;
      clearRing();
      if (!r.silent) deps.onNotice(NETWORK_TEXT); // 응답을 하나라도 들었으면 네트워크 문제가 아니다
    }, MOVE_ACK_TIMEOUT_MS);
  }

  return {
    async start() {
      if (!visibilityBound && typeof document !== "undefined") {
        visibilityBound = true;
        document.addEventListener("visibilitychange", onVisibility);
      }
      await boot();
    },
    syncPlayers,
    invalidateTagSizes,
    setScene(l) {
      if (look?.spectator && !l?.spectator) {
        for (const actor of actors.values()) setActorRing(actor, null);
      }
      if (l?.nightTable && !look?.nightTable && !l.seats[deps.mySeat()]?.ghost) {
        clearAckTimer();
        clearRing();
        hideCue();
      }
      look = l;
    },
    tableSeatAt,
    panTable,
    deny(seat) {
      const a = actors.get(seat) ?? null;
      if (a === null || a.exit !== null) return;
      // 사람이 하는 동작이 먼저다: 재생 중이면 손사래도 놀란 표정도 건너뛴다(상한에도 넣지 않는다)
      if (isEmoting(seat, Date.now())) return;
      const h = a.handle as PlayableCharacter;
      h.playEmote?.("deny");
      h.setFace?.("surprise");
    },
    emote(seat, id) {
      if (disposed) return;
      if (startEmote(seat, id)) emitEmotes();
    },
    setLightGraphics: degrade.setLight,
    stopAllEmotes() {
      if (emotePlaying.length === 0) return;
      for (const p of emotePlaying) stopHandleEmote(p.seat);
      emotePlaying = [];
      emitEmotes();
    },
    surprise(seat) {
      const a = actors.get(seat) ?? null;
      if (a === null || a.exit !== null) return;
      (a.handle as PlayableCharacter).setFace?.("surprise");
    },
    tap,
    suspectAt,
    walkTo,
    notifyMoveSent,
    cancelMove: clearRing,
    async retry() {
      dispatch({ t: "retry" });
      await boot();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      offEmote();
      bootGen++;
      if (visibilityBound) document.removeEventListener("visibilitychange", onVisibility);
      if (resizeTimer !== null) clearTimeout(resizeTimer);
      if (cueTimer !== null) clearTimeout(cueTimer);
      if (tickTimer !== null) clearInterval(tickTimer);
      clearAckTimer();
      ring = null;
      cue = null;
      teardownRenderer();
    },
    sample(seat, t) {
      return store.positionOf(seat, t ?? deps.serverNow());
    },
    renderer() {
      return renderer;
    },
    characterOf(seat) {
      return actors.get(seat)?.handle ?? null;
    },
    costumeOf(seat) {
      return actors.get(seat)?.costume ?? null;
    },
    ring() {
      return ring === null ? null : { ...ring.target };
    },
    shown(seat) {
      const a = actors.get(seat);
      return a === undefined ? null : { x: a.pos.x, z: a.pos.z, at: lastDrawAt };
    },
    nightSeats() {
      return nightRestSeats.map(({ seat, x, z }) => ({ seat, x, z }));
    },
    status() {
      return status;
    },
    interactiveMs() {
      return interactiveAt;
    },
    suspectNotes() {
      const out: Record<number, { total: number; visible: number }> = {};
      for (const a of actors.values()) {
        const c = a.handle.noteCounts?.();
        if (c !== undefined && c.total > 0) out[a.seat] = { total: c.total, visible: c.visible };
      }
      return out;
    },
  };
}
