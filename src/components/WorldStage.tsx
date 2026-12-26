import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { isAlive } from "../../shared/game/alive";
import { phaseKey } from "../../shared/game/audience";
import { DEFAULT_LOOK } from "../../shared/game/look";
import type { ClientMessage, EmoteId, MapId, PublicPlayer, RoomView } from "../../shared/protocol";
import { MOVE_COORD_LIMIT } from "../../shared/protocol";
import { devicePrefs, useDevicePrefs } from "../net/devicePrefs";
import { useReducedMotion } from "../net/useReducedMotion";
import { HEADER_BOTTOM, PANEL_HEIGHT } from "../world/camera";
import { createTapTracker, TAP_SLOP_PX } from "../world/input";
import { createWorldRuntime, EXIT_CURTAIN_MS, EXIT_MS, ringKindAttr } from "../world/runtime";
import type { RingKind, WorldModules, WorldRuntime } from "../world/runtime";
import type { SceneLook } from "../world/presence";
import { DEFAULT_BUDGET_STEP } from "../world/renderer";
import { initialMapStatus, MAP_STATUS_COPY } from "../world/status";
import type { MapStatusState } from "../world/status";
import type { WorldStore } from "../world/store";
import type { TurnTagLayout } from "../world/tagOrder";
import { installCameraHook, installEmotesHook, installGhostsHook, installLooksHook, installMapHook, installPinHook, installWorldTestHooks, worldTestHooksEnabled } from "../world/testHooks";
import { MapStatusCard } from "./MapStatusCard";
import { PlayerPortrait } from "./PlayerPortrait";
import { Button } from "./Button";
import { V2Icon } from "./v2/V2Icon";
import { HeadStack } from "./v2/HeadStack";
import type { HeadStackProps } from "./v2/HeadStack";
import "../styles/world.css";

// 로비 맵 화면: 캔버스 한 장 + 입력 면 + 이름표 층. three 는 world/runtime 의 import() 로만 열린다(이 파일은 three 를 모른다).
// 위치·카메라·투영은 런타임의 rAF 한 루프가 한다 — 프레임마다 React 가 다시 그리지 않는다. React 는 틀과 글(이름표 내용·접근성)만 맡는다.
// 닉네임은 React 텍스트 노드로만 그린다(HTML 문자열 주입 없음, T-06-29).

function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** 채팅 입력칸(ChatPanel 의 [data-chat-input])에 포커스가 있는가 — D4: 이때의 탭은 걷지 않고 키보드만 닫는다 */
function chatInputFocused(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLElement && el.matches("[data-chat-input]");
}

/** 키보드를 닫은 탭의 뒤따르는 click 을 삼키는 시간·거리(px). 터치의 click 은 손을 뗀 직후 같은 자리에 온다 */
const DISMISS_CLICK_MS = 500;
const DISMISS_CLICK_PX = 10;

/**
 * D4 보강(19-08): 키보드를 닫은 탭에 뒤따르는 같은 자리의 click 을 한 번 삼킨다.
 * 포커스가 풀리면 키보드 동안 그리지 않던 방장 줄·오른쪽 열이 손가락 아래에 새로 그려질 수 있고, 터치의 click 은 그때 다시 맞춰 보아 새 단추를 누른다.
 * 자리가 다르거나 시간이 지난 click 은 건드리지 않는다.
 */
function swallowDismissClick(x: number, y: number): void {
  const off = (): void => {
    window.removeEventListener("click", onClick, true);
    window.clearTimeout(timer);
  };
  const onClick = (e: MouseEvent): void => {
    if (Math.abs(e.clientX - x) > DISMISS_CLICK_PX || Math.abs(e.clientY - y) > DISMISS_CLICK_PX) return;
    e.stopPropagation();
    e.preventDefault();
    off();
  };
  const timer = window.setTimeout(off, DISMISS_CLICK_MS);
  window.addEventListener("click", onClick, true);
}

/** 자동 강등이 내린 단계. 맵이 바뀌어 장면을 새로 만들어도 이 탭에서는 같은 단계로 시작한다 */
let rememberedStep = DEFAULT_BUDGET_STEP;

const SCENE_LABEL = "지하 재즈 바 로비. 바닥을 누르면 그쪽으로 걸어가요";

/** 이름표는 런타임이 첫 위치를 놓을 때까지 보이지 않는다(옛 자리 0,0 에서 한 프레임 번쩍이지 않게). 값이 늘 같아 React 가 다시 쓰지 않는다. */
const TAG_INITIAL_STYLE: CSSProperties = { opacity: 0 };

/** 지목 대상. 기본은 이름표 버튼이고, 의심딱지는 캐릭터 몸을 직접 누른다. */
export interface WorldPick {
  seats: ReadonlySet<number>;
  hit?: "body";
  /** 지금 고른 좌석(aria-pressed) */
  mine?: number;
  /** 버튼의 접근성 이름. 닉네임을 받아 문장을 만든다("{닉네임}님 지목하기") */
  label(nickname: string, seat?: number): string;
  onPick(seat: number): void;
  /** 이름표 층(role=group)의 접근성 이름 */
  group: string;
  /** 참이면(연결 끊김 등) 이름표 버튼은 aria-disabled="true" 이고 눌러도 onPick 을 부르지 않는다. 누르기 영역·모양은 그대로 */
  disabled?: boolean;
  /** 있으면 이름표 버튼마다 이 data 속성에 좌석 번호를 단다(E2E 표식, 예 "data-suspect-tag"). 없으면 기존 data-pick 뿐 */
  attr?: `data-${string}`;
}

export interface WorldStageProps {
  view: RoomView;
  store: WorldStore;
  send(msg: ClientMessage): boolean | void;
  canSend: boolean;
  decorative?: boolean;
  /** 서버시각 − 로컬시각(ms) */
  offset: number;
  /** 스테이지 사각형의 위 끝(헤더 블록 아래, 안전 영역 포함)과 아래 패널 높이 — 06-15 의 Lobby 가 재서 넘긴다. 없으면 HEADER_BOTTOM 62 / PANEL_HEIGHT 250(로비 패널 기본값, LOG_H + 154) */
  stageInsets?: { top: number; bottom: number };
  /** 실제 지목 UI 영역을 읽어 이름표가 정수리 위의 여백을 사용하게 한다. */
  turnTagLayout?: RefObject<TurnTagLayout | undefined>;
  /** 머리 위에 입력 중 알약(…)을 그릴 좌석(07-18). 서버가 보낸 신호와 내 입력만 담겨 온다 */
  typingSeats?: ReadonlySet<number>;
  /** 게임 단계의 장면 상태(08-08). 없으면 로비 — 모든 좌석을 그린다. 있으면 show 인 좌석만 캐릭터·이름표가 생긴다(GHOST-01) */
  scene?: SceneLook;
  /** 결과의 역할 공개 전에는 경기 중 기본 의상을 이어서 보여 준다. */
  showDefaultOutfits?: boolean;
  /** 그 좌석의 캐릭터가 손사래와 놀란 표정을 한 번 한다(결정 0049 — 지목 선두가 바뀐 사람). nonce 가 바뀔 때마다 한 번 */
  deny?: { seat: number; nonce: number };
  /** 그 좌석의 캐릭터가 놀란 표정만 한 번 짓는다(손사래 없음 — 암살당한 본인의 연출, 09-20). nonce 가 바뀔 때마다 한 번 */
  surprise?: { seat: number; nonce: number };
  /** 이동이 허용된 단계인가(기본 true). 거짓이면 맵 탭은 링도 move 도 보내지 않는다 — 권위는 서버 canMove 다(MAP-04) */
  canWalk?: boolean;
  /** 있으면 그 좌석들의 이름표가 지목 버튼이 된다 */
  pick?: WorldPick;
  onTableSeat?(seat: number): void;
  /**
   * 무대(캐릭터 빈 곳 포함) 탭 한 번마다 불린다 — 결과 화면의 건너뛰기(11-05, D-25). 끌기·입력칸 포커스 중 탭(키보드 닫기)에는 부르지 않는다.
   * canWalk 가 거짓이어도 부른다(걷기 요청과 무관한 알림이다)
   */
  onStageTap?(): void;
  /**
   * 화면 연출 동작 큐(결과 화면의 박수, 11-05): 각 항목의 nonce 가 새로 보일 때마다 그 좌석의 캐릭터가 동작을 한 번 재생한다(deny·surprise 와 같은 규칙 — 처음 마운트 때의 값은 지난 일이다).
   * 서버 동작과 같은 재생 목록·동시 상한을 쓰고 서버로는 아무것도 보내지 않는다
   */
  emoteCues?: readonly { seat: number; id: EmoteId; nonce: number }[];
  /** 결과 장면에서 런타임이 실제로 입힌 직업 의상 표(좌석 → 의상 id)와 어두워진 좌석이 바뀔 때만 불린다(E2E 훅용, 11-05) */
  onCostumes?(costumes: Readonly<Record<number, string>>, dimmed: readonly number[]): void;
  /** 캔버스·입력 면 위, 이름표 층 아래에 깔리는 장식(시민 편 긴장 비네트). 터치를 막지 않는 부품만 넣는다 */
  underlay?: ReactNode;
  /** 토론에서 마지막으로 말한 사람의 말. 머리 옆에 잠깐 띄운다(결정 0138). 같은 글이 채팅 기록에 남아 읽히므로 여기서는 읽히지 않는다 */
  speech?: { seat: number; text: string; at: number } | undefined;
  /** 좌석별 이름표 쌓임 속성(득표 배지·선두·도장·내 선택·투표함·직업 칩 …)과 발밑 고리 종류 */
  tagProps?: (seat: number) => Partial<Omit<HeadStackProps, "name" | "seat">> & { ring?: RingKind; turn?: boolean };
  onNotice(text: string): void;
  /** 있을 때만 연결이 끊긴 사람의 이름표가 [내보내기] 버튼이 된다(대기실 전용 — 게임 중 서버는 CANNOT_KICK) */
  onKick?(seat: number, nickname: string): void;
  onLeave(): void;
  onReady?(): void;
  exiting?: boolean;
  onExited?(): void;
  loadModules?: () => Promise<WorldModules>;
  /** [새로 고침] 카드가 부른다. 기본은 location.reload(테스트가 바꿔 끼운다) */
  reload?: () => void;
}

/** 접근성 목록 항목: "{닉네임} 님" + ", 방장" · ", 나" · ", 연결 끊김" */
function listLabel(p: PublicPlayer, mySeat: number): string {
  return `${p.nickname}님${p.isHost ? ", 방장" : ""}${p.seat === mySeat ? ", 나" : ""}${p.bot ? ", 봇" : ""}${p.connected ? "" : ", 연결 끊김"}`;
}

export function WorldStage(props: WorldStageProps) {
  const { view } = props;
  // 방의 맵 id(MAP-06, D-22): 로비·시작 전(view.map 없음)은 bar. 렌더러는 생성 때 한 번 장면을 고르므로 맵이 바뀌면 런타임을 새로 만든다(아래 효과의 의존)
  const mapId: MapId = view.map ?? "bar";
  const reduced = useReducedMotion();
  const showDefaultOutfits = props.showDefaultOutfits ?? (!view.resting && view.phase !== "lobby");
  const stagePlayers = useMemo(() => showDefaultOutfits
    ? view.players.map((player) => player.look === undefined || player.look === DEFAULT_LOOK ? player : { ...player, look: DEFAULT_LOOK })
    : view.players, [showDefaultOutfits, view.players]);
  const live = useRef({ props, reduced, stagePlayers });
  useLayoutEffect(() => {
    live.current = { props, reduced, stagePlayers };
  });

  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const tagRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<WorldRuntime | null>(null);
  const [tracker] = useState(createTapTracker);
  const tableDrag = useRef<{ id: number; x: number; y: number; lastX: number; active: boolean } | null>(null);
  // 손가락을 대는 순간 입력칸에 포커스가 있었던 포인터(D4). 떼는 순간에 정하지 않는 이유: 마우스는 누르는 동안 브라우저가 포커스를 옮긴다.
  const downWhileTyping = useRef(new Set<number>());
  const [mapStatus, setMapStatus] = useState<MapStatusState>(initialMapStatus);
  // 3D 를 열 수 없는 기기(결정 0134): 같은 이름표 층을 초상 그림 격자로 놓아 끝까지 같은 판을 한다
  const flat = mapStatus.status === "unsupported" || mapStatus.status === "failed";
  const readyReported = useRef(false);

  // 방을 나간 사람의 이름표는 퇴장 연출(180ms) 동안 남겨 둔다. view 가 바뀐 같은 렌더에서 계산해 한 프레임도 비지 않게 한다.
  const [seenPlayers, setSeenPlayers] = useState(view.players);
  const [leaving, setLeaving] = useState<PublicPlayer[]>([]);
  if (seenPlayers !== view.players) {
    setSeenPlayers(view.players);
    const here = new Set(view.players.map((p) => p.seat));
    const gone = reduced ? [] : seenPlayers.filter((p) => !here.has(p.seat));
    setLeaving((l) => [...l.filter((x) => !here.has(x.seat) && !gone.some((g) => g.seat === x.seat)), ...gone]);
  }
  useEffect(() => {
    if (leaving.length === 0) return;
    const snapshot = leaving;
    const timer = setTimeout(() => setLeaving((l) => l.filter((x) => !snapshot.includes(x))), EXIT_MS + 30);
    return () => clearTimeout(timer);
  }, [leaving]);

  // 런타임은 마운트 한 번에 하나다(맵 id 가 바뀔 때만 새로 만든다). 바뀌는 prop 은 live ref 로 읽는다(재시작 없이 최신 값).
  useEffect(() => {
    const host = hostRef.current;
    const tagLayer = tagRef.current;
    if (host === null || tagLayer === null) return;
    // 테스트 훅은 ?e2e=1(세션 저장) 또는 개발 빌드에서만 — 같은 조건에서 소프트웨어 렌더러도 허용한다(E2E 헤드리스, RESEARCH A13)
    const hooksOn = worldTestHooksEnabled(window.location.search, sessionStore(), import.meta.env.DEV);
    // window.__mfGhosts(유령으로 그리는 좌석과 연출 상태): 같은 훅 문맥에서만 보인다.
    const ghostsHook = hooksOn ? installGhostsHook() : null;
    // window.__mfPin(핀 조명 대상·켜짐 수준, 09.1.1-11): 같은 훅 문맥에서만. DOM 이 아니다
    const pinHook = hooksOn ? installPinHook() : null;
    // window.__mfCamera(카메라 시점·배율, 21-09): 같은 훅 문맥에서만. DOM 이 아니다
    const cameraHook = hooksOn ? installCameraHook() : null;
    // window.__mfEmotes(받은 동작 프레임·재생 중 좌석, 10-03, L33): 같은 훅 문맥에서만. DOM 이 아니다
    const emotesHook = hooksOn ? installEmotesHook() : null;
    // window.__mfLooks(좌석별 무대 기본 의상, 10-04, L33): 같은 훅 문맥에서만. DOM 이 아니다
    const looksHook = hooksOn ? installLooksHook() : null;
    // window.__mfMap(이 렌더러에 올린 맵 id, 11-13, L33): 같은 훅 문맥에서만. DOM 이 아니다
    const mapHook = hooksOn ? installMapHook(mapId) : null;
    const runtime = createWorldRuntime({
      host,
      tagLayer,
      store: live.current.props.store,
      serverNow: () => Date.now() + live.current.props.offset,
      mySeat: () => live.current.props.view.me.seat,
      players: () => live.current.stagePlayers,
      reducedMotion: () => live.current.reduced,
      suspectTargets: () => {
        const { pick, canSend, exiting } = live.current.props;
        return pick?.hit === "body" && canSend && !pick.disabled && !exiting ? pick.seats : undefined;
      },
      spectatorRing: (seat) => live.current.props.tagProps?.(seat)?.ring,
      stageRect: () => {
        const ins = live.current.props.stageInsets;
        const h = host.clientHeight || window.innerHeight;
        return { top: ins?.top ?? HEADER_BOTTOM, bottom: h - (ins?.bottom ?? PANEL_HEIGHT) };
      },
      getTurnTagLayout: () => live.current.props.turnTagLayout?.current,
      onStatus: setMapStatus,
      onNotice: (text) => live.current.props.onNotice(text),
      onRing: (at) => {
        const root = rootRef.current;
        if (root === null) return;
        if (at === null) root.removeAttribute("data-ring");
        else root.setAttribute("data-ring", `${at.x.toFixed(2)},${at.z.toFixed(2)}`);
      },
      onGhosts: ghostsHook?.set,
      onPin: pinHook?.set,
      onEmotes: emotesHook?.set,
      onLooks: looksHook?.set,
      onCostumes: (costumes, dimmed) => live.current.props.onCostumes?.(costumes, dimmed),
      onZoom: pinHook?.setZoom,
      onCamera: (state) => cameraHook?.set(state),
      allowSoftware: hooksOn,
      budgetStep: rememberedStep,
      lightGraphics: devicePrefs().lightGraphics,
      onBudgetStep: (step) => {
        rememberedStep = step;
      },
      loadModules: live.current.props.loadModules,
      mapId: () => mapId,
      compactBar: mapId === "bar",
    });
    runtimeRef.current = runtime;
    runtime.setScene(live.current.props.scene ?? null);
    const offHooks = hooksOn ? installWorldTestHooks(runtime, live.current.props.store) : null;
    void runtime.start();
    return () => {
      offHooks?.();
      ghostsHook?.off();
      pinHook?.off();
      cameraHook?.off();
      emotesHook?.off();
      looksHook?.off();
      mapHook?.off();
      runtime.dispose();
      if (runtimeRef.current === runtime) runtimeRef.current = null;
    };
  }, [mapId]);

  // 맵이 처음 열리면 한 번 알린다(06-15 가 PhaseHeader 안내를 접는 데 쓴다)
  useEffect(() => {
    if ((mapStatus.status !== "ready" && !flat) || readyReported.current) return;
    readyReported.current = true;
    live.current.props.onReady?.();
  }, [mapStatus.status, flat]);

  // 나가기: night-900 으로 420ms 덮은 뒤 렌더러·캐릭터 자원을 해제하고 알린다. 걷던 캐릭터는 그 자리에서 멈춘다.

  const exiting = props.exiting === true;
  useEffect(() => {
    if (!exiting) return;
    const timer = setTimeout(() => {
      runtimeRef.current?.dispose();
      live.current.props.onExited?.();
    }, EXIT_CURTAIN_MS);
    return () => clearTimeout(timer);
  }, [exiting]);

  // view 가 바뀌면 퇴장·끊김 표시를 런타임에 맞춘다(그리기 전에)
  useLayoutEffect(() => {
    runtimeRef.current?.syncPlayers();
  }, [stagePlayers]);

  const measuresTurnTags = view.phase === "nomination" && props.turnTagLayout !== undefined;
  useLayoutEffect(() => {
    if (measuresTurnTags) runtimeRef.current?.invalidateTagSizes();
  }, [measuresTurnTags, props.typingSeats, props.tagProps]);

  const { lightGraphics } = useDevicePrefs();
  const lightShown = useRef(lightGraphics);
  useEffect(() => {
    if (lightShown.current === lightGraphics) return; // 처음 값은 런타임을 만들 때 건넸다
    lightShown.current = lightGraphics;
    runtimeRef.current?.setLightGraphics(lightGraphics);
  }, [lightGraphics]);

  // 장면 상태가 바뀌면 런타임에 건넨다(그리기 전에)
  useLayoutEffect(() => {
    runtimeRef.current?.setScene(props.scene ?? null);
  }, [props.scene]);

  // 단계(판:일차:단계)가 바뀌면 재생 중인 동작을 모두 끝낸다 — 밤 → 아침으로 동작이 이어져 보이지 않게(T-10-10). 처음 마운트에서는 부르지 않는다
  const phaseKeySeen = useRef<string | null>(null);
  const currentPhaseKey = phaseKey({ phase: view.phase, day: view.day?.n, round: view.round });
  useLayoutEffect(() => {
    if (phaseKeySeen.current !== null && phaseKeySeen.current !== currentPhaseKey) runtimeRef.current?.stopAllEmotes();
    phaseKeySeen.current = currentPhaseKey;
  }, [currentPhaseKey]);

  // 손사래: 처음 마운트 때의 값은 지난 일이라 하지 않는다(재접속·화면 전환에서 되살리지 않는다)
  const denySeen = useRef(props.deny?.nonce);
  useLayoutEffect(() => {
    const d = props.deny;
    if (d === undefined || d.nonce === denySeen.current) return;
    denySeen.current = d.nonce;
    runtimeRef.current?.deny(d.seat);
  }, [props.deny]);

  // 놀란 표정: deny 와 같은 규칙(처음 마운트 때의 값은 지난 일이다)
  const surpriseSeen = useRef(props.surprise?.nonce);
  useLayoutEffect(() => {
    const d = props.surprise;
    if (d === undefined || d.nonce === surpriseSeen.current) return;
    surpriseSeen.current = d.nonce;
    runtimeRef.current?.surprise(d.seat);
  }, [props.surprise]);

  // 화면 연출 동작 큐: 새로 보이는 (좌석, nonce) 마다 한 번. 처음 마운트 때의 값은 이미 본 것으로 친다
  const cuesSeen = useRef(new Set((props.emoteCues ?? []).map((c) => `${c.seat}:${c.nonce}`)));
  useLayoutEffect(() => {
    for (const c of props.emoteCues ?? []) {
      const key = `${c.seat}:${c.nonce}`;
      if (cuesSeen.current.has(key)) continue;
      cuesSeen.current.add(key);
      runtimeRef.current?.emote(c.seat, c.id);
    }
  }, [props.emoteCues]);

  // 목적지 하나(탭·표지 공통): 정수 두 개만 보낸다. 내 캐릭터는 같은 길로 바로 걷고 서버 구간이 오면 맞춘다(결정 0059).
  const sendWalk = (at: { x: number; z: number }): void => {
    const { props: p } = live.current;
    const runtime = runtimeRef.current;
    if (runtime === null) return;
    const clamp = (v: number): number => Math.max(-MOVE_COORD_LIMIT, Math.min(MOVE_COORD_LIMIT, Math.round(v * 100)));
    const dest = { x: clamp(at.x), z: clamp(at.z) };
    const sent = p.send({ t: "move", x: dest.x, z: dest.z });
    if (sent === false) runtime.cancelMove();
    else runtime.notifyMoveSent(Date.now() + p.offset, dest);
  };

  // 탭 하나: 링을 바로 띄우고 목적지 정수 두 개만 보낸다.
  const onTap = (clientX: number, clientY: number): void => {
    const { props: p } = live.current;
    const runtime = runtimeRef.current;
    p.onStageTap?.();
    if (runtime === null || p.exiting) return;
    if (p.scene?.table && p.onTableSeat) {
      const seat = runtime.tableSeatAt?.(clientX, clientY);
      if (seat !== null && seat !== undefined) p.onTableSeat(seat);
      return;
    }
    if (!p.canSend) return;
    if (p.pick?.hit === "body" && !p.pick.disabled) {
      const seat = runtime.suspectAt(clientX, clientY);
      if (seat !== null) {
        p.pick.onPick(seat);
        return;
      }
    }
    if (p.canWalk === false) return;
    const at = runtime.tap(clientX, clientY);
    if (at === null) return;
    sendWalk(at);
  };

  const mySeat = view.me.seat;
  const here = new Set(view.players.map((p) => p.seat));
  const scene = props.scene;
  const shown = (seat: number): boolean => scene === undefined || scene.seats[seat]?.show === true;
  const nightTable = scene?.nightTable !== undefined;
  // 보이지 않는 좌석은 이름표도 만들지 않는다(T-08-30)
  const spotSeat = scene?.focusSeat ?? scene?.table?.focus;
  const roster = !flat && (scene?.spectator || nightTable) ? [] : [...view.players, ...leaving.filter((p) => !here.has(p.seat))]
    .filter((p) => shown(p.seat));
  const canKick = view.me.isHost && props.canSend && props.onKick !== undefined;
  const pick = props.pick;

  const stateClass = exiting ? "is-exiting" : flat ? "is-open is-flat" : mapStatus.status === "ready" ? "is-open" : mapStatus.status === "lost" || mapStatus.status === "recreating" ? "is-redrawing" : "";

  return (
    <div ref={rootRef} className={stateClass ? `mf-world ${stateClass}` : "mf-world"} data-world-stage data-table-night={nightTable ? "" : undefined} data-table-camera={scene?.table?.mode ?? (nightTable ? "eye" : undefined)} aria-hidden={props.decorative || undefined}>
      <div ref={hostRef} className="mf-world__canvas" role="img" aria-label={scene?.table ? "재즈 바 테이블" : SCENE_LABEL} />
      <div
        className="mf-world__input"
        onPointerDown={(e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          const typing = chatInputFocused();
          if (typing) downWhileTyping.current.add(e.pointerId);
          else downWhileTyping.current.delete(e.pointerId);
          tracker.down(e.pointerId, e.clientX, e.clientY, Date.now());
          if (!typing && !live.current.props.scene?.nightTable && live.current.props.scene?.table?.mode === "eye" && tableDrag.current === null) {
            tableDrag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, active: false };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }
        }}
        onPointerMove={(e) => {
          tracker.move(e.pointerId, e.clientX, e.clientY);
          const drag = tableDrag.current;
          if (drag?.id !== e.pointerId) return;
          const dx = e.clientX - drag.x;
          if (!drag.active && (Math.abs(dx) < TAP_SLOP_PX || Math.abs(dx) < Math.abs(e.clientY - drag.y))) return;
          drag.active = true;
          runtimeRef.current?.panTable(e.clientX - drag.lastX);
          drag.lastX = e.clientX;
        }}
        onPointerUp={(e) => {
          const at = tracker.up(e.pointerId, e.clientX, e.clientY, Date.now());
          if (tableDrag.current?.id === e.pointerId) tableDrag.current = null;
          const typing = downWhileTyping.current.delete(e.pointerId);
          if (at === null) return;
          // D4: 입력칸에 포커스가 있는 동안의 탭은 키보드만 닫는다(blur). 걷기 요청도 링도 없다. 닫힌 뒤의 탭부터 평소처럼 걷는다.
          if (typing) {
            if (chatInputFocused()) {
              (document.activeElement as HTMLElement).blur();
              swallowDismissClick(e.clientX, e.clientY);
            }
            return;
          }
          onTap(at.x, at.y);
        }}
        onPointerCancel={(e) => {
          if (tableDrag.current?.id === e.pointerId) tableDrag.current = null;
          downWhileTyping.current.delete(e.pointerId);
          tracker.cancel(e.pointerId);
        }}
        onLostPointerCapture={(e) => {
          if (tableDrag.current?.id === e.pointerId) tableDrag.current = null;
          downWhileTyping.current.delete(e.pointerId);
          tracker.cancel(e.pointerId);
        }}
      />
      {props.underlay}
      <div
        ref={tagRef}
        style={flat ? ({ "--flat-top": `${props.stageInsets?.top ?? HEADER_BOTTOM}px`, "--flat-bottom": `${props.stageInsets?.bottom ?? PANEL_HEIGHT}px` } as CSSProperties) : undefined}
        className="mf-world__tags"
        data-chalk={scene?.chalk === undefined ? undefined : `${scene.chalk.x.toFixed(2)},${scene.chalk.z.toFixed(2)}`}
        role={pick && !scene?.table ? "group" : undefined}
        aria-label={!scene?.table ? pick?.group : undefined}
      >
        {/* 지목 단계에는 이름표 버튼이 같은 사람들을 읽으므로 목록은 읽히지 않게 한다(한 벌만 둔다) */}
        <ul className="mf-world__sr mf-sr-only" aria-label={`방에 있는 사람 ${view.players.length}명`} aria-hidden={pick ? true : undefined}>
          {view.players.map((p) => (
            <li key={p.seat}>{listLabel(p, mySeat)}</li>
          ))}
        </ul>
        {props.speech && props.speech.seat !== mySeat ? (
          <p key={`speech:${props.speech.seat}:${props.speech.at}`} className="mf-world__speech" data-speech-seat={props.speech.seat} aria-hidden="true"><span>{props.speech.text}</span></p>
        ) : null}
        {roster.map((p) => {
          const current = here.has(p.seat);
          const me = p.seat === mySeat;
          const away = !p.connected;
          const pickable = current && pick !== undefined && pick.seats.has(p.seat);
          const bodyPick = pickable && pick.hit === "body";
          const kickable = !pickable && current && canKick && away && !me;
          const { ring, turn, ...extra } = props.tagProps?.(p.seat) ?? {};
          // 탈락 표식은 GameMap에서 관전자에게만 준다.
          const ghostSeat = extra.ghost === true;
          const hideTyping = !isAlive(p) && !ghostSeat;
          const cones = scene?.notes?.[p.seat]?.length ?? 0;
          const tag = (
            <HeadStack
              name={p.nickname}
              seat={p.seat}
              me={me}
              bot={p.bot}
              host={view.phase === "lobby" && !view.resting && p.isHost ? true : undefined}
              away={away}
              typing={!hideTyping && props.typingSeats?.has(p.seat) === true}
              ghost={scene?.seats[p.seat]?.ghost === true ? true : undefined}
              mine={pickable && pick.mine === p.seat ? true : undefined}
              {...extra}
            />
          );
          const stack = flat ? (
            <span className="mf-flat" data-flat-seat={p.seat} data-spot={spotSeat === p.seat ? "" : undefined}>
              <span className="mf-flat__face">
                <PlayerPortrait seat={p.seat} animal={p.animal} variant="participant" />
                {cones > 0 ? <span className="mf-flat__cones"><V2Icon name="postitFilled" size={14} />{cones}</span> : null}
              </span>
              {tag}
            </span>
          ) : tag;
          return (
            <div
              key={p.seat}
              className="mf-world__tag"
              data-seat={p.seat}
              data-me={me ? "true" : undefined}
              data-away={away ? "true" : undefined}
              data-ghost-seat={ghostSeat ? "true" : undefined}
              data-lead={extra.lead ? "true" : undefined}
              // 지목에서 지금 차례인 사람: 런타임이 이름표를 겹침 맨 앞으로 올린다(HeadStack 으로는 넘기지 않는다)
              data-turn={turn ? "true" : undefined}
              data-suspect-target={bodyPick && props.canSend && !pick.disabled ? "" : undefined}
              data-ring-kind={ring === undefined ? undefined : ringKindAttr(ring)}
              aria-hidden={kickable || (pickable && !scene?.table) ? undefined : true}
              style={TAG_INITIAL_STYLE}
              onClick={flat && scene?.table && props.onTableSeat ? () => props.onTableSeat?.(p.seat) : undefined}
            >
              {pickable && !scene?.table ? (
                <button
                  type="button"
                  className={bodyPick ? "mf-world__pick mf-world__pick--body" : "mf-world__pick"}
                  data-pick={p.seat}
                  {...(pick.attr !== undefined ? { [pick.attr]: p.seat } : {})}
                  data-call={extra.call ? "" : undefined}
                  aria-label={pick.label(p.nickname, p.seat)}
                  aria-pressed={pick.mine === p.seat}
                  aria-disabled={props.canSend && pick.disabled !== true ? undefined : true}
                  // 버튼을 눌러도 채팅 입력칸의 포커스(키보드)를 뺏지 않는다
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const pickNow = live.current.props.pick;
                    if (live.current.props.canSend && !pickNow?.disabled && pickNow?.seats.has(p.seat)) pickNow.onPick(p.seat);
                  }}
                >
                  {stack}
                </button>
              ) : kickable ? (
                <button type="button" className="mf-world__kick" aria-label={`${p.nickname}님 내보내기`} onClick={() => live.current.props.onKick?.(p.seat, p.nickname)}>
                  {stack}
                </button>
              ) : (
                stack
              )}
            </div>
          );
        })}
      </div>
      {mapStatus.status === "failed" && !props.decorative ? (
        // 도중에 그림이 끊긴 기기는 새로 고침으로 3D 가 돌아올 수 있다. 판은 초상으로 이어지므로 누르지 않아도 된다
        <Button variant="secondary" className="mf-world__reopen" onClick={() => (props.reload ?? (() => window.location.reload()))()}>
          {MAP_STATUS_COPY.failed.action}
        </Button>
      ) : null}
      <div className="mf-world__veil">
        <MapStatusCard
          status={mapStatus.status}
          onRetry={() => void runtimeRef.current?.retry()}
        />
      </div>
    </div>
  );
}
