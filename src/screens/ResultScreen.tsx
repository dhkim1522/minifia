import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { isAlive } from "../../shared/game/alive";
import { lockedOutfits } from "../../shared/game/look";
import type { ClientMessage, EmoteId, MapId, PhaseId, RoomView } from "../../shared/protocol";
import { emitSignal } from "../audio/signals";
import { Button } from "../components/Button";
import { CaseLogSheet } from "../components/CaseLogSheet";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { Sheet } from "../components/Sheet";
import { PlayerName } from "../components/PlayerName";
import { PlayerPortrait } from "../components/PlayerPortrait";
import { RoomChatDock } from "../components/v2/RoomChatDock";
import { DressSheet } from "../components/v2/DressSheet";
import { ReadyPill } from "../components/v2/ReadyPill";
import { TopToast, useTopToast } from "../components/v2/TopToast";
import { V2Icon } from "../components/v2/V2Icon";
import { WorldStage } from "../components/WorldStage";
import type { WorldStageProps } from "../components/WorldStage";
import { DRESS_TEXT } from "../game/dressText";
import { ownAnimalOf } from "../game/playerIdentity";
import { HIGHLIGHT_MS, highlightsOf, type Highlight } from "../game/highlights";
import { castOf, holdSnap, markTimes, recallState, RESULT_TIMELINE, satSlots, slotsFor, stateAt, walkSnap, winningTeam } from "../game/resultDirector";
import type { CastMember, ResultState } from "../game/resultDirector";
import { READY_TEXT } from "../game/resultText";
import { ROLE_TEXT } from "../game/roleText";
import { RESULT_TEXT } from "../game/verdict";
import { faceSrc } from "../net/assets";
import type { ChatStore } from "../net/chatStore";
import { useChat } from "../net/useChat";
import { useDress } from "../net/useDress";
import { diffRoomViews, toastForDiff } from "../net/roomDiff";
import { useMapInsets } from "../net/useMapInsets";
import { useReady, type RestingFace } from "../net/useReady";
import { useReducedMotion } from "../net/useReducedMotion";
import { GATHER_CENTER } from "../world/camera";
import type { SceneLook, SeatLook } from "../world/presence";
import type { Shot } from "../world/shots";
import type { WorldStore } from "../world/store";
import { installResultHook, worldTestHooksEnabled } from "../world/testHooks";
import "../styles/game.css";
import "../styles/result.css";
import "../styles/sheet.css";

export interface ResultScreenProps {
  /** result 가 있는 ended view. RoomScreen 이 result 없는 프레임은 이 화면으로 보내지 않는다 */
  view: RoomView & { result: NonNullable<RoomView["result"]> };
  /** 진행 중 사용한 무대 위에 결과를 얹을 때 넘기는 렌더링 상태. */
  stageHost?: (props: WorldStageProps) => void;
  /** 위치 스토어. 연출 걷기·최종 자리는 이 스토어에 클라이언트가 만든 snap 한 프레임으로 먹인다(서버 상태는 바꾸지 않는다, T-11-16) */
  store: WorldStore;
  chat: ChatStore;
  send: (msg: ClientMessage) => boolean | void;
  canSend: boolean;
  /** 서버시각 − 로컬시각(ms) */
  offset: number;
  /** 연결 epoch. 스토어 snap 에 실린다 */
  epoch: number;
  /** 나가기 확인 뒤(leave 가 보내졌을 때) 부른다. RoomScreen 이 "left" 로 잇는다 */
  onExit: () => void;
  /**
   * 같은 접속에서 이 화면으로 오기 직전 단계(RoomScreen 의 usePhaseArrival). execution·morning 에서 온 마운트만 시간표를 돈다.
   * 재접속·처음 마운트는 null/없음이라 곧바로 최종 상태다
   */
  arrivedFrom?: PhaseId | null | undefined;
  menuButton?: ReactNode;
}

/** 결과 화면 장면: 재즈 바는 자기 의자 시점과 승리 조명을 쓴다. */
function sceneOf(cast: ReturnType<typeof castOf>, state: ResultState, sat: readonly number[], mapId: MapId | undefined, shots: readonly Shot[] | undefined): SceneLook {
  const seats: Record<number, SeatLook> = {};
  // 쉬었다가 합류한 사람(11-12, D-13): 참가자 밖 별도 자리에 반투명 0.5 로 선다. 직업 의상·어둠·칩이 없다
  for (const seat of sat) seats[seat] = { show: true, ghost: false, opacity: SAT_OPACITY };
  for (const c of cast) {
    const costume = state.costumes[c.seat]; // 탈락 좌석은 표에 없다 — 유령 그림(진 팀이면 어둡게)
    seats[c.seat] = { show: true, ghost: !c.alive && state.stage !== "recall", ...(costume !== undefined ? { costume } : {}), ...(state.dimmed.includes(c.seat) ? { dim: true as const } : {}) };
  }
  return {
    camera: { mode: "fixed", target: { x: GATHER_CENTER.x, z: GATHER_CENTER.z }, zoom: 1, ...(mapId === "bar" ? { barSeats: true } : {}) },
    ...(mapId === "bar" ? { table: { mode: "eye" as const, ...(state.stage === "recall" && shots !== undefined ? { shots } : {}) } } : {}),
    lighting: "night",
    tension: 0,
    pin: state.lit ? { mode: "point", x: GATHER_CENTER.x, z: GATHER_CENTER.z } : null,
    seats,
  };
}

function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** 쉬었던 사람(sat)의 몸 불투명도(UI-SPEC A-5) */
const SAT_OPACITY = 0.5;

/** 쉬게 될 사람 확인 시트(11-12, D-12): 쉬게 될 사람 얼굴 줄(이름 글자 없음, 접근성 이름은 닉네임) + 한 줄 + [시작][취소]. 초점은 [취소] — 엔터 한 번으로 시작되지 않는다 */
function RestSheet({ faces, onStart, onCancel }: { faces: readonly RestingFace[]; onStart: () => void; onCancel: () => void }) {
  const cancelRef: RefObject<HTMLButtonElement | null> = useRef<HTMLButtonElement>(null);
  return (
    <Sheet label={READY_TEXT.rest} onClose={onCancel} initialFocusRef={cancelRef}>
      {(requestClose, closing) => (
        <>
          <div className="mf-rest__faces" data-rest-faces="">
            {faces.slice(0, REST_FACES_MAX).map((f) => (
              <img key={f.seat} className="mf-rest__face" data-rest-face="" src={faceSrc(f.seat, f.animal)} alt={f.nickname} width={40} height={40} />
            ))}
          </div>
          <h2 className="mf-t-heading mf-sheet__title">{READY_TEXT.rest}</h2>
          <div className="mf-sheet__actions">
            <Button variant="primary" block disabled={closing} onClick={onStart}>
              {READY_TEXT.confirmStart}
            </Button>
            <Button ref={cancelRef} variant="secondary" block disabled={closing} onClick={requestClose}>
              {READY_TEXT.confirmCancel}
            </Button>
          </div>
        </>
      )}
    </Sheet>
  );
}

/** 확인 시트 얼굴 줄의 최대 개수 */
const REST_FACES_MAX = 7;

/** 박수 큐 한 묶음(WorldStage emoteCues). nonce 가 새로 보일 때마다 한 번 재생한다 */
type ClapCues = readonly { seat: number; id: EmoteId; nonce: number }[];

/** 사건의 전말을 찍는 구도. 장면마다 좌우를 바꿔 다가간다 */
function recallShots(highlights: readonly Highlight[], start: number): Shot[] {
  return highlights.map((h, i) => ({
    frame: { kind: "close", seat: h.focus, dist: 1.95, side: i % 2 === 0 ? 0.4 : -0.45, y: 1.42, ty: 1.12, fov: 46 },
    at: start + i * HIGHLIGHT_MS,
    push: 0.1,
  }));
}

/** 내 결과 한 줄: 밤 의심과 탈락 뒤 예측을 맞혔는지. 아무것도 고르지 않았으면 없다 */
export function myResultLine(tally: RoomView["me"]["guessTally"]): string | null {
  const part = (label: string, t: { hits: number; of: number } | undefined) => t === undefined || t.of === 0 ? []
    : [t.of === 1 ? `${label} ${t.hits === 1 ? "적중" : "빗나감"}` : `${label} ${t.of}번 중 ${t.hits}번 적중`];
  const parts = [...part("내 의심", tally?.suspect), ...part("내 예측", tally?.next)];
  return parts.length === 0 ? null : parts.join(" · ");
}

function RecallCard({ scene, cast, players }: { scene: Highlight; cast: readonly CastMember[]; players: RoomView["players"] }) {
  const player = (seat: number) => players.find((p) => p.seat === seat);
  const job = cast.find((c) => c.seat === scene.focus)?.job;
  return (
    <section className="mf-result__recall" data-recall={scene.kind} aria-live="polite">
      <span className="mf-result__recall-day">{`${scene.n}일째`}</span>
      <h1>{scene.title}</h1>
      <p>
        <PlayerName seat={scene.focus}>{player(scene.focus)?.nickname ?? `${scene.focus + 1}번 자리`}</PlayerName>
        {job === undefined ? null : <span className={job === "mafia" ? "is-mafia" : undefined}>{ROLE_TEXT[job].name}</span>}
      </p>
      {scene.faces.length === 0 ? null : (
        <div className="mf-result__recall-faces">
          {scene.faces.map((seat) => <PlayerPortrait key={seat} seat={seat} animal={player(seat)?.animal} label={player(seat)?.nickname ?? ""} />)}
        </div>
      )}
    </section>
  );
}

function ResultSummary({ cast, players, winner, won, rolesVisible, mine, again }: {
  cast: readonly CastMember[];
  players: RoomView["players"];
  winner: NonNullable<RoomView["result"]>["winner"];
  /** 내 편이 이겼는가. 이 판에 없던 사람은 undefined */
  won: boolean | undefined;
  rolesVisible: boolean;
  /** 내 결과 한 줄 */
  mine: string | null;
  /** 한 판 더 버튼 */
  again: ReactNode;
}) {
  const icon = winner === "mafiaWin" ? "roleMafia" : "roleCitizen";
  const title = RESULT_TEXT.title[winner];
  const outcome = won === undefined ? null : <p className="mf-result__outcome" data-result-outcome={won ? "win" : "lose"}>{won ? RESULT_TEXT.won : RESULT_TEXT.lost}</p>;
  const style = { "--mf-result-rows": Math.ceil(cast.length / 2) } as CSSProperties;
  return (
    <section className="mf-result__summary" data-result-summary="" data-winner={winner}
      data-result-summary-step={rolesVisible ? "roles" : "winner"} style={style} aria-label="게임 결과">
      {rolesVisible ? <>
        <div className="mf-result__summary-title">{outcome}<h1>{title}</h1></div>
        {mine === null ? null : <p className="mf-result__mine" data-result-mine="">{mine}</p>}
        <ol className="mf-result__roles" aria-label="모두의 직업">
          {cast.map(({ seat, job }) => {
            const player = players.find((entry) => entry.seat === seat);
            const ready = player?.connected === true && player.ready === true;
            return (
              <li key={seat} className="mf-result__role" data-result-role-row={seat} data-again={ready ? "true" : undefined}>
                <PlayerPortrait className="mf-result__role-face" seat={seat} animal={player?.animal} />
                <div className="mf-result__role-identity">
                  <PlayerName seat={seat}>{player?.nickname ?? `${seat + 1}번 자리`}</PlayerName>
                  <span className={job === "mafia" ? "is-mafia" : undefined}>{ROLE_TEXT[job].name}</span>
                </div>
                {ready ? <V2Icon className="mf-result__role-again" name="check" size={18} label={READY_TEXT.ready} /> : null}
              </li>
            );
          })}
        </ol>
        <div className="mf-result__again">{again}</div>
      </> : (
        <div className="mf-result__winner-card" data-result-announce="">
          <V2Icon name={icon} size={48} />
          {outcome}
          <h1>{title}</h1>
        </div>
      )}
    </section>
  );
}

export function ResultScreen({ view, store, chat, send, canSend, offset, epoch, onExit, arrivedFrom, menuButton, stageHost }: ResultScreenProps) {
  const { result } = view;
  const toast = useTopToast();
  const { show } = toast;
  const [leaveOpen, setLeaveOpen] = useState(false);
  const { rootRef, headerRef, panelRef, inputRef, kbOpen, stageInsets } = useMapInsets();

  useLayoutEffect(() => {
    const root = rootRef.current;
    const panel = panelRef.current;
    if (root === null || panel === null) return;
    const measure = () => root.style.setProperty("--mf-panel-h", `${panel.offsetHeight}px`);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [panelRef, rootRef]);

  // 출연자 표는 내용이 바뀔 때만 다시 만든다 — 같은 결과가 다시 와도(닉네임·연결 상태만 바뀐 view) 시계·자리 snap 을 다시 시작하지 않는다
  const castKey = `${result.seats.map((s) => `${s.seat}:${s.job}`).join(",")}|${view.players.map((p) => `${p.seat}:${isAlive(p) ? 1 : 0}`).join(",")}`;
  const cast = useMemo(() => castOf(view), [castKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const winner = result.winner;
  const tl = RESULT_TIMELINE;
  const highlights = useMemo(() => highlightsOf(result, (seat) => cast.find((c) => c.seat === seat)?.alive === true), [cast]); // eslint-disable-line react-hooks/exhaustive-deps

  // 연출 시계(각자 폰 안): 마운트 때 한 번 정한 연출 여부. 진행 중이던 단계에서 넘어온 마운트에서만 시간표를 돈다. 앞쪽 음수 구간은 사건의 전말이다(장면마다 HIGHLIGHT_MS). 재접속·처음 마운트·모션 줄이기는 곧바로 최종 상태다(이후 view 가 다시 와도 되돌아가지 않는다)
  const reduced = useReducedMotion();
  const arrival = arrivedFrom !== undefined && arrivedFrom !== null && arrivedFrom !== "ended" && arrivedFrom !== "lobby";
  const [reveal] = useState<boolean>(() => !reduced && arrival);
  const [recallCount] = useState(() => (reveal ? highlights.length : 0));
  const recallMs = recallCount * HIGHLIGHT_MS;
  const [recallAt] = useState(() => Date.now() + offset);
  const shots = useMemo(() => recallShots(highlights, recallAt), [highlights, recallAt]);
  // 서버가 view.result 에 싣는 칭호 목록은 읽지도 그리지도 않는다(결정 0083-7). 연출은 시간표가 5600ms 최종 상태에서 끝난다
  // mark = 마지막으로 닿은 시간표 시각. 상태는 mark 의 순수 함수(stateAt)라 프레임마다 다시 그리지 않고 표시각마다 한 번 바꾼다
  const [mark, setMark] = useState<number>(reveal ? -recallMs : tl.finalAtMs);
  const [skipped, setSkipped] = useState(false);
  const [cues, setCues] = useState<ClapCues>([]);
  const markRef = useRef(mark);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const nonce = useRef(0);

  // 쉬었던 사람(sat, 11-12): 참가자 링 밖 별도 자리. 방의 맵(view.map, 없으면 재즈 바)에서 걸을 수 있는 칸으로 보정한다
  const satKey = view.players.filter((p) => p.sat === true).map((p) => p.seat).sort((a, b) => a - b).join(",");
  const satSeats = useMemo<number[]>(() => (satKey === "" ? [] : satKey.split(",").map(Number)), [satKey]);
  const mapId: MapId = view.map ?? "bar";

  const recalled = mark < 0 ? highlights[Math.floor((mark + recallMs) / HIGHLIGHT_MS)] : undefined;
  const state = useMemo(() => recalled ? recallState(cast, [recalled.focus, ...recalled.faces]) : stateAt(mark, cast, winner), [recalled, mark, cast, winner]);
  const scene = useMemo(() => sceneOf(cast, state, satSeats, view.map, shots), [cast, state, satSeats, view.map, shots]);

  // 위치: 모두 자기 둘레 자리로. 연출이면 스토어의 마지막 위치에서 걷는 구간(1200ms), 아니면 한 점 구간이다. 런타임이 만들어지기 전(레이아웃 효과)에 먹여 첫 프레임부터 맞다.
  // 서버 상태가 아니라 이 폰의 연출이다 — 서버 시각 기준(t0 = 지금 + offset)으로 만들어 런타임이 서버 구간과 똑같이 그린다. 새 연결(epoch)이면 다시 먹인다
  const slots = useMemo(() => ({ ...slotsFor(cast, mapId), ...satSlots(satSeats, mapId) }), [cast, satSeats, mapId]);
  const offsetRef = useRef(offset);
  offsetRef.current = offset; // 시계 보정이 흔들려도 snap 을 다시 먹이지 않는다(먹일 때만 읽는다)
  const feed = useCallback(
    (walk: boolean) => {
      const t0 = Date.now() + offsetRef.current;
      let ents;
      if (walk && view.map !== "bar") {
        const starts: Record<number, { x: number; z: number } | undefined> = {};
        for (const seat of Object.keys(slots).map(Number)) starts[seat] = store.positionOf(seat, t0) ?? undefined;
        ents = walkSnap(slots, starts, t0, mapId);
      } else {
        ents = holdSnap(slots, t0);
      }
      store.applyFrame({ t: "world", k: "snap", at: t0, ents }, Math.max(store.currentEpoch(), epoch));
    },
    [store, slots, epoch, mapId, view.map],
  );
  useLayoutEffect(() => {
    feed(reveal && markRef.current < tl.flipStartMs);
  }, [feed]); // eslint-disable-line react-hooks/exhaustive-deps

  // 표시각마다 setTimeout 으로 단계를 바꾼다. 조명이 켜지는 순간 이긴 팀 박수 큐(최대 4)를 만든다(T-11-17)
  // 소리 신호(12-11, D-15): 시계가 단계·뒤집힘 수를 바꾸는 이 goto 에서만, 사건마다 한 번 나간다(flip·light 둘). 건너뛰어 지나친 마크는 goto 를 거치지 않으니 신호도 없다.
  // 연출 없는 마운트(재접속·처음 마운트)는 reveal 이 없어 신호가 없다. 인자는 정수·불리언뿐이다(좌석·직업·닉네임 없음)
  const myCast = cast.find((c) => c.seat === view.me.seat);
  const iWin = myCast === undefined ? true : myCast.team === winningTeam(winner);
  const iWinRef = useRef(iWin);
  iWinRef.current = iWin;
  const goto = useCallback(
    (m: number) => {
      markRef.current = m;
      setMark(m);
      const clap = stateAt(m, cast, winner).clap;
      if (clap.length > 0) setCues(clap.map((seat) => ({ seat, id: "clap" as const, nonce: ++nonce.current })));
      if (reveal && m < 0) emitSignal({ kind: "result", step: "scene", i: (m + recallMs) / HIGHLIGHT_MS });
      if (reveal && m >= tl.flipStartMs && m < tl.lightAtMs) {
        const i = (m - tl.flipStartMs) / tl.flipGapMs;
        if (Number.isInteger(i) && i < cast.length) emitSignal({ kind: "result", step: "flip", i });
      }
      if (reveal && m === tl.lightAtMs) emitSignal({ kind: "result", step: "light", win: iWinRef.current });
    },
    [cast, winner, reveal], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // 모션 줄이기로 곧바로 최종 상태가 열린 도착: 승패 소리 한 번만(뒤집기·조명 시계가 없다). 부모의 소리 훅 효과가 같은 커밋에서 새 단계를 먼저 받도록 한 틱 미룬다
  const lightSent = useRef(false);
  useEffect(() => {
    if (!arrival || reveal || lightSent.current) return;
    const t = setTimeout(() => {
      lightSent.current = true;
      emitSignal({ kind: "result", step: "light", win: iWinRef.current });
    }, 0);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const schedule = useCallback(
    (from: number) => {
      for (const t of timers.current) clearTimeout(t);
      timers.current = [...Array.from({ length: recallCount }, (_, i) => i * HIGHLIGHT_MS - recallMs), ...markTimes(cast.length)]
        .filter((m) => m > from)
        .map((m) => setTimeout(() => goto(m), m - from));
    },
    [cast.length, goto, recallCount, recallMs],
  );
  useEffect(() => {
    if (!reveal) return;
    schedule(-recallMs);
    goto(-recallMs);
    return () => {
      for (const t of timers.current) clearTimeout(t);
      timers.current = [];
    };
    // 마운트 한 번: 연출은 처음 받은 결과에서만 돈다(이후 같은 result 가 다시 와도 시계를 다시 시작하지 않는다)
  }, [reveal]); // eslint-disable-line react-hooks/exhaustive-deps

  // 건너뛰기(D-25): 4600 전의 무대 탭 한 번이면 4600 상태로 점프한다(전원 뒤집힘 + 조명, 승리 알림은 건너뜀). 남은 시간표는 이어진다. 4600 이후 탭은 아무 일 없다
  const skip = useCallback(() => {
    if (!reveal || markRef.current >= tl.lightAtMs) return;
    schedule(tl.lightAtMs);
    setSkipped(true);
    feed(false);
    goto(tl.lightAtMs);
  }, [reveal, schedule, feed, goto]); // eslint-disable-line react-hooks/exhaustive-deps

  // 18-05(D-02): 다른 참가자가 직접 고른 옷(나간 사람 포함) — 서버 view.players 에서 나를 빼고 다시 계산한다(로비와 같은 규칙)
  const takenOutfits = useMemo(() => lockedOutfits(view.players.filter((p) => p.seat !== view.me.seat)), [view.players, view.me.seat]);
  const hook = useRef<ReturnType<typeof installResultHook> | null>(null);
  useLayoutEffect(() => {
    if (!worldTestHooksEnabled(window.location.search, sessionStore(), import.meta.env.DEV)) return;
    const h = installResultHook();
    hook.current = h;
    return () => {
      h.off();
      hook.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    hook.current?.patch({ stage: state.stage });
  }, [state.stage]);
  // 쉬었던 사람 훅(11-12): sat 좌석 오름차순. 값은 좌석 번호뿐이다(DOM 속성이 아니다)
  useLayoutEffect(() => {
    hook.current?.patch({ sat: satSeats });
  }, [satSeats]);
  const onCostumes = useCallback((costumes: Readonly<Record<number, string>>, dimmed: readonly number[]) => {
    hook.current?.patch({ costumes: { ...costumes }, dimmed: [...dimmed] });
  }, []);

  // 채팅: 결과 단계에서 서버는 typing·emote 를 버린다 — 클라이언트가 보내지 않게 한 겹 막는다. 보낼 수 있는 건 view.me.chat 이 all 일 때뿐이다(D-11)
  const guardedSend = useCallback((msg: ClientMessage) => (msg.t === "typing" || msg.t === "emote" ? true : send(msg)), [send]);
  const binding = useChat({ store: chat, connection: { send: guardedSend, canSend }, view });
  const chatOpen = view.me.chat === "all";

  // 다시 하기 알약(11-12, D-11·D-12): 승리 조명(4600) 때 활성이 된다. 상태·잠금·시작 확인은 훅이 쥐고 이 화면은 그린다. 거절은 알리지 않는다(서버가 다시 보낸 state 대로 그린다, L40)
  const pillActive = mark >= tl.lightAtMs;
  const rematch = useReady({ view, send, canSend, stageActive: pillActive });
  const rematchToast = rematch.toast;
  useEffect(() => {
    if (rematchToast !== null) show(rematchToast.text);
  }, [rematchToast, show]);
  // 방장 이양 알림(11-12, D-17): 서버 view 두 개의 차이로만 만든다(방장이 다른 좌석으로 바뀐 것). 첫 스냅샷·재연결 직후에는 없다. 입장·퇴장 알림과 기록 줄은 결과 단계에 없다
  const prevView = useRef<RoomView | null>(null);
  const prevEpoch = useRef(epoch);
  useEffect(() => {
    if (prevEpoch.current !== epoch) {
      prevEpoch.current = epoch;
      prevView.current = null;
    }
    const prev = prevView.current;
    const diff = diffRoomViews(prev, view);
    prevView.current = view;
    const t = toastForDiff({ joined: [], left: [], newHost: diff.newHost });
    if (t) show(t.text, t.icon);
  }, [view, epoch, show]);

  // 꾸미기(11-12, D-16): 연출이 끝난 최종 상태에서 오른쪽 열에 [꾸미기]. 로비와 같은 DressSheet·useDress(서버 dress 문이 ended 를 연다). 바꾼 의상은 직업 의상에 가려 다음 판 대기실에서 보인다
  const [dressOpen, setDressOpen] = useState(false);
  const dress = useDress({ view, send, canSend });
  const dressBtnRef = useRef<HTMLButtonElement>(null);
  const restoreDressFocus = useRef(false);
  const openDress = () => {
    inputRef.current?.blur();
    setDressOpen(true);
  };
  const closeDress = () => {
    restoreDressFocus.current = true;
    setDressOpen(false);
  };
  useEffect(() => {
    if (dressOpen || !restoreDressFocus.current) return;
    restoreDressFocus.current = false;
    dressBtnRef.current?.focus();
  }, [dressOpen]);
  const finished = mark >= tl.announceEndMs;

  const readyPill = <ReadyPill starts={rematch.starts} on={rematch.mine} n={rematch.ready} m={rematch.total} dim={rematch.starts && !rematch.canStart} inactive={!pillActive || !canSend || rematch.pending} onPress={rematch.press} />;
  const mine = myResultLine(view.me.guessTally);
  const [logOpen, setLogOpen] = useState(false);

  const stageNotice = useCallback((message: string) => show(message), [show]);
  const stageLeave = useCallback(() => setLeaveOpen(true), []);
  const isHost = view.me.isHost;
  // 방장은 모두를 대기실로 되돌리고, 다른 사람은 방에서 나간다. 결과는 방장이 누를 때까지 남는다(결정 0132)
  const resultActions = (
    <>
      <button type="button" className="mf-room-tool mf-result__tool" data-result-log="" onClick={() => setLogOpen(true)}>{READY_TEXT.log}</button>
      <button type="button" className="mf-room-tool mf-result__tool" data-result-home={isHost ? "lobby" : "leave"} disabled={!canSend}
        onClick={() => (isHost ? send({ t: "toLobby", round: view.round ?? 1 }) : stageLeave())}>{isHost ? READY_TEXT.lobby : READY_TEXT.home}</button>
      <button ref={dressBtnRef} type="button" className="mf-room-tool" data-float="dress" data-room-tool="dress" aria-label={DRESS_TEXT.open} inert={dressOpen || kbOpen} disabled={!canSend} onClick={openDress}>
        <V2Icon name="hanger" size={22} />
      </button>
    </>
  );
  const showDefaultOutfits = state.stage === "recall" || state.stage === "gather" || state.stage === "flip";
  const stageProps = useMemo<WorldStageProps>(() => ({
    view: dress.stageView, store, send, canSend, offset, showDefaultOutfits,
    ...(stageInsets ? { stageInsets } : {}), scene, canWalk: false, onCostumes,
    onStageTap: skip, emoteCues: cues, onNotice: stageNotice, onLeave: stageLeave,
  }), [dress.stageView, store, send, canSend, offset, showDefaultOutfits, stageInsets, scene, onCostumes, skip, cues, stageNotice, stageLeave]);
  useLayoutEffect(() => { stageHost?.(stageProps); }, [stageHost, stageProps]);
  const Root = stageHost ? "section" : "main";
  return (
    <Root ref={rootRef} className={stageHost ? "mf-root mf-result mf-result--embedded" : "mf-root mf-result"} data-result-stage={state.stage} data-reveal={String(reveal)} data-winner={winner} data-kb-open={kbOpen ? "true" : undefined}>
      {stageHost ? null : <WorldStage {...stageProps} />}
      <div className="mf-result__scrim" aria-hidden="true" />
      <header ref={headerRef} className="mf-result__header">
        <div className="mf-room-header__actions">{menuButton}</div>
      </header>
      <TopToast {...toast.props} />
      {recalled ? <>
        <div key={mark} className="mf-result__cut" aria-hidden="true" />
        <RecallCard scene={recalled} cast={cast} players={view.players} />
      </> : null}
      {mark >= tl.lightAtMs ? (
        <ResultSummary cast={cast} players={view.players} winner={winner} won={myCast === undefined ? undefined : iWin} rolesVisible={skipped || !state.announce} mine={mine} again={readyPill} />
      ) : null}
      <section ref={panelRef} className="mf-result__panel" data-world-panel="" data-result-panel="">
        <RoomChatDock
          binding={{ ...binding, channel: "all", sendDisabled: binding.sendDisabled === true || !chatOpen, emotes: [] }}
          kbOpen={kbOpen}
          inputRef={inputRef}
          actions={finished ? resultActions : null}
        />
      </section>
      {dressOpen ? (
        <DressSheet
          value={dress.look}
          onPick={dress.pick}
          onClose={closeDress}
          disabled={!canSend}
          taken={takenOutfits}
          wearer={ownAnimalOf(view)}
        />
      ) : null}
      {logOpen ? <CaseLogSheet view={view} highlights={highlights} onNotice={show} onClose={() => setLogOpen(false)} /> : null}
      {rematch.confirm !== null ? <RestSheet faces={rematch.confirm.resting} onStart={rematch.confirmStart} onCancel={rematch.cancelConfirm} /> : null}
      {leaveOpen ? (
        <ConfirmSheet
          title="방에서 나갈까요?"
          confirmLabel="나가기"
          confirmDisabled={!canSend}
          onConfirm={() => {
            // leave 가 서버에 닿지 않았는데 입장 정보를 지우면 자리만 유령으로 남는다. 보냈을 때만 나간다
            if (send({ t: "leave" }) === false) show("연결이 불안정해요. 다시 시도해 주세요");
            else onExit();
          }}
          onClose={() => setLeaveOpen(false)}
        />
      ) : null}
    </Root>
  );
}
