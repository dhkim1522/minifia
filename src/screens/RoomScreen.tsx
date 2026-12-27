import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { isAlive } from "../../shared/game/alive";
import { MAP_PHASES } from "../../shared/game/movement";
import { phaseKey } from "../../shared/game/audience";
import type { PhaseId, RemovedReason, RoomView } from "../../shared/protocol";
import { testFeaturesEnabled } from "../../shared/testMode";
import { emitSignal } from "../audio/signals";
import { useSound } from "../audio/useSound";
import { hostChimeOf } from "../game/hostLine";
import { nightDarkOf } from "../game/nightDark";
import { Button } from "../components/Button";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { Icon } from "../components/Icon";
import { PeopleSheet, otherPeople } from "../components/PeopleSheet";
import { PhaseIntro } from "../components/PhaseIntro";
import { ReconnectBanner } from "../components/ReconnectBanner";
import { RoleCardSheet } from "../components/RoleCardSheet";
import type { RoleCardTab } from "../components/RoleCardSheet";
import { Sheet } from "../components/Sheet";
import { TestToolsButton, TestToolsSheet } from "../components/TestTools";
import { HostBand, HostDock } from "../components/v2/HostBand";
import { TopToast, useTopToast } from "../components/v2/TopToast";
import { UpdateNotice } from "../components/UpdateNotice";
import { SettingsSheet } from "../components/SettingsSheet";
import { SoundButton } from "../components/v2/SoundButton";
import { V2Icon } from "../components/v2/V2Icon";
import { DAY_COPY } from "../game/dayView";
import { MORNING_TEXT, morningText } from "../game/eliminationText";
import { PRIVATE_ACTION_TITLE, RESULT_ANNOUNCEMENT_TITLE, roundLabel } from "../game/phaseText";
import { READY_TEXT } from "../game/resultText";
import { keywordPresentationOf } from "../game/keywordView";
import { voteOpenOf } from "../game/dayScene";
import { noExecutionPrefix, winnerText } from "../game/verdict";
import { preloadDuskAssets, preloadRoleAssets } from "../net/assets";
import { ownAnimalOf } from "../game/playerIdentity";
import { ChatStore } from "../net/chatStore";
import { useMutedPeople } from "../net/mutedPeople";
import { usePhaseArrival } from "../net/phaseArrival";
import { usePendingServerTime } from "../net/usePendingServerTime";
import { useFixedRoomHeight } from "../net/useFixedRoomHeight";
import { useFirstGameGuide } from "../net/useFirstGameGuide";
import { loadSeenCount, saveSeenCount, unseenCount } from "../net/recordsSeen";
import { useDayFx } from "../net/useDayFx";
import { useWillLetter } from "../net/useWillLetter";
import { useReducedMotion } from "../net/useReducedMotion";
import { useRoomConnection } from "../net/useRoomConnection";
import { useBackGuard } from "../net/useBackGuard";
import { useWakeLock } from "../net/useWakeLock";
import { EXIT_CURTAIN_MS, preloadWorld } from "../world/runtime";
import { WorldStore } from "../world/store";
import { worldTestHooksEnabled } from "../world/testHooks";
import { PreGame } from "./PreGame";
import { Assigning } from "./Assigning";
import { BenchView } from "./BenchView";
import { GameMap } from "./GameMap";
import { Lobby } from "./Lobby";
import { ResultScreen } from "./ResultScreen";
import { Keyword } from "./Keyword";
import { RoleReveal } from "./RoleReveal";
import "../styles/phase.css";
import "../styles/room.css";
import "../styles/room-menu.css";

// gaveUp: 30초 연결 실패 뒤 [처음으로]. App 은 default 분기로 입장 정보를 지우지 않고 첫 화면으로 간다.
export type ExitReason = RemovedReason | "votedOut" | "replaced" | "gaveUp";

interface RoomScreenProps {
  code: string;
  token: string;
  onExit: (reason: ExitReason) => void;
  /** 첫 화면의 [혼자 연습]으로 들어왔다 */
  practice?: boolean;
}

// 단계가 바뀔 때만 보이지 않는 aria-live 영역이 읽는 문구. 대기실은 읽을 것이 없다.
const PHASE_ANNOUNCE: Record<PhaseId, (view: RoomView) => string> = {
  lobby: () => "",
  assigning: (view) => view.map === "bar" ? "테이블로 모이고 있어요" : "직업을 나눠 주고 있어요",
  roleReveal: () => "직업 확인",
  keyword: () => "첫 단서",
  dayAnnounce: (view) => keywordPresentationOf(view) === undefined ? `${roundLabel(view.day?.n ?? 1)} 토론 시작` : "단서 공개",
  discussion: () => "토론",
  night: nightAnnounce,
  morning: morningAnnounce,
  defense: () => "최후 변론",
  execution: executionAnnounceOf,
  answerReveal: () => "제시어 공개",
  nomination: () => "지목",
  runoff: () => "결선", // 09.1.1-14: 동점 결선 화면(GameMap)
  showdown: () => "마지막 셋", // 09.1.1-15: 마지막 3인 결전 화면(GameMap)
  verdict: () => "생사 투표",
  // 결과가 있으면 승리 팀까지 읽는다(result 없는 옛 서버 프레임은 연결 중… 화면이라 짧은 문구)
  ended: (view) => (view.result ? winnerText(view.result.winner).announce : "게임이 끝났어요"),
};

// 결과 발표에서는 화면의 공개 결과 또는 본인의 탈락 결과를 읽는다.
function morningAnnounce(view: RoomView): string {
  const morning = view.day?.morning;
  if (morning?.eliminated !== undefined && morning.eliminated === view.me.seat) return `${RESULT_ANNOUNCEMENT_TITLE}. ${MORNING_TEXT.victim}`;
  const nicknameOf = (seat: number) => view.players.find((p) => p.seat === seat)?.nickname;
  return `${RESULT_ANNOUNCEMENT_TITLE}. ${morningText(morning, nicknameOf).text}`;
}

// 라운드와 소등 단계 뒤에 내 조작이나 관전 상태를 읽는다.
// 처형 없음으로 온 밤이면 그 앞에 `처형 없음. ` 을 붙인다(22-10 P22-4 — 이유별 문구 없음). 큰 글은 시각 알림이고 이 문구가 읽는다.
function nightAnnounce(view: RoomView): string {
  const noExecution = view.day?.noExecution;
  return `${noExecution ? noExecutionPrefix(noExecution.reason) : ""}${nightAnnounceBase(view)}`;
}

function nightAnnounceBase(view: RoomView): string {
  const head = `${roundLabel(view.day?.n ?? 1)} ${PRIVATE_ACTION_TITLE}. `;
  const me = view.players.find((p) => p.seat === view.me.seat);
  if (me && !isAlive(me)) return `${head}탈락했어요, 관전 중`;
  switch (view.me.role) {
    case "mafia":
      return `${head}${(view.me.allies ?? []).some((seat) => view.players.some((p) => p.seat === seat && isAlive(p))) ? "동료와 함께 한 명을 노려요" : "한 명을 노려요"}`;
    case "police":
      return `${head}누구를 조사할까요?`;
    case "doctor":
      return `${head}누구를 살릴까요?`;
    case "citizen":
      return `${head}${DAY_COPY.nightHintCitizen}`;
    default:
      return head.trimEnd();
  }
}

// 처형 안내(결정 0060-5): `{닉네임} 님 처형` 하나뿐이다(문구 번호 없음). 처형된 자리를 못 찾으면(서버 이상) `처형`.
// 처형 단계는 처형자가 있을 때만 있다(22-12 P22-14) — 부결·동점·0표는 단계가 없어 `처형 없음` 갈래가 없다. 처형자 좌석은 day.execution(없으면 day.candidate)에서 읽는다.
function executionAnnounceOf(view: RoomView): string {
  const seat = view.day?.execution?.seat ?? view.day?.candidate;
  const nickname = seat === undefined ? undefined : view.players.find((p) => p.seat === seat)?.nickname;
  return nickname === undefined ? "처형" : `${nickname}님 처형`;
}

// 장면 키: 낮 시작·토론·지목·최후 변론·생사 투표·처형(지도 단계)은 같은 장면(GameMap)이라 같은 키를 쓴다 — 단계가 바뀌어도 맵(three 렌더러)을 다시 만들지 않는다(DAY-07).
// 밤·아침(08-18 임시 틀, UI-SPEC A1)도 같은 맵이다. 옛 투표 세 단계는 08-19 에 화면을 지웠고 08-22 에 PhaseId 에서도 지웠다. 낮 시작 전용 화면은 없다(결정 0030).
// 래퍼와 장면은 장면에 들어올 때만 mf-phase-enter 가 돈다. 그 밖은 단계 이름이 키다.
function sceneKey(phase: PhaseId, map: RoomView["map"]): string {
  switch (phase) {
    case "dayAnnounce":
    case "discussion":
    case "nomination":
    case "runoff":
    case "showdown":
    case "defense":
    case "verdict":
    case "execution":
    case "answerReveal": // 첫날 발표·제시어 공개·토론에서 같은 맵을 유지한다.
    case "night":
    case "morning":
      return "gameMap";
    // 재즈 바는 착석부터 결과까지 같은 WebGL 무대를 쓴다.
    case "assigning":
    case "roleReveal":
    case "keyword":
      return map === "bar" ? "gameMap" : "preGame";
    case "ended":
      return map === "bar" ? "gameMap" : "ended";
    default:
      return phase;
  }
}

/** E2E 훅이 켜진 문맥인가(?e2e=1·개발 빌드). 소리 훅 window.__mfSound 의 켜짐 판정이다 */
function soundHookOn(): boolean {
  let store: Storage | null = null;
  try {
    store = typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    store = null;
  }
  return worldTestHooksEnabled(window.location.search, store, import.meta.env.DEV);
}

// 방 화면 틀: 재접속 띠(대기실에서는 맵 위에 떠 있고, 그 밖의 단계에서는 흐름 안에서 본문을 밀어냄) + 본문. 단계 화면은 본문 자리에 붙는다.
export function RoomScreen({ code, token, onExit, practice = false }: RoomScreenProps) {
  const connection = useRoomConnection(code, token);
  const { status, banner, view, removedReason } = connection;
  const firstGameGuide = useFirstGameGuide(view);
  const introAt = usePendingServerTime(view?.phaseStartsAt, connection.offset);
  const roomRef = useRef<HTMLDivElement>(null);
  const [practiceOn, setPracticeOn] = useState(practice);
  const endPractice = useCallback(() => setPracticeOn(false), []);
  useFixedRoomHeight(roomRef);

  // 로비 맵의 위치 스토어: 연결과 같은 수명이다. 연결 훅 바로 뒤에 world 프레임을 구독해 첫 snap 을 놓치지 않는다(MAP-05).
  // 로비를 떠났다 돌아와도 같은 스토어를 쓴다 — 돌아오면 서버가 다시 보낸 snap 이 구간을 통째로 바꾼다.
  const [store] = useState(() => new WorldStore());
  // 채팅 저장소도 연결과 같은 수명이다 — 로비 줄이 게임이 시작돼도 같은 흐름으로 이어진다(방 한 번 들어오면 한 흐름, 리서치 Pattern 5).
  // 같은 구독 하나로 world 와 채팅 프레임을 나눠 먹인다. 시각은 저장소가 읽지 않고 받은 때를 넘긴다.
  const [chat] = useState(() => new ChatStore());
  const { onEvent } = connection;
  // 신고·차단(결정 0135)
  const muted = useMutedPeople(code, view?.players, chat);
  const { props: peopleToast, show: showPeopleToast } = useTopToast();
  // world snap 이 도착한 횟수. 판 번호가 바뀐 view 를 그리기 전에 새 판 snap 이 먼저 와 있으면 월드 저장소를 비우지 않는다(방금 받은 위치를 지우지 않는다, 11-12)
  const worldSnaps = useRef(0);
  // 낮 연출(채팅 시스템 줄·결과 알림): 서버 view 두 개의 공개 정보 차이로만 만든다. 낮 시작은 역할 확인·밤에서 들어오므로 맵 화면이 아니라 방 화면이 직전 view 를 쥐어야 한다.
  const { announce, deny, fading, killFx, policeResult } = useDayFx({ view, epoch: connection.epoch, chat });
  // 암살 유언 편지(결정 0063-3): 같은 ChatStore 의 라이브 유언 카드와 view 차이로만 만든다
  const letter = useWillLetter({ view, epoch: connection.epoch, chat });
  // 12-10: 받은 동작 프레임의 소리 신호가 "내 동작" 인지 가를 내 좌석(구독은 한 번만 걸리므로 ref 로 읽는다)
  const mySeatRef = useRef<number | null>(null);
  mySeatRef.current = view?.me.seat ?? null;
  useEffect(
    () =>
      onEvent((e, meta) => {
        if (e.t === "world") {
          if (e.k === "snap") worldSnaps.current += 1;
          store.applyFrame(e, meta.epoch);
        }
        else if (e.t === "reported") showPeopleToast(e.ok ? "신고했어요" : "신고하지 못했어요. 다시 시도해 주세요", e.ok ? "check" : undefined);
        else if (e.t === "emote") {
          store.applyEmote(e, meta.epoch); // 동작은 채팅 저장소로 보내지 않는다(10-03)
          // 12-10: 몸 동작을 재생하는 바로 그 자리에서 소리 신호 하나. 받지 못한 프레임·옛 연결 번호의 프레임(저장소가 버리는 것)은 신호도 없다(LS-4)
          if (meta.epoch >= store.currentEpoch()) emitSignal({ kind: "emote", id: e.id, mine: e.seat === mySeatRef.current });
        }
        else if (e.t === "chat" || e.t === "typing" || e.t === "chatLog" || e.t === "chatReject") {
          chat.apply(e, meta.epoch, Date.now());
          // 12-09: 방금 받은 라이브 유언·쪽지 카드가 화면에 보일 시각에 ui.card 한 번. 숫자(남은 ms)만 보낸다 — 카드 종류·글은 소리 쪽으로 가지 않는다(LS-5).
          // 귓속말·재접속 복원 줄은 접근자가 null 이라 신호가 없다.
          if (e.t === "chat" && (e.k === "will" || e.k === "note")) {
            const revealAt = chat.lastLiveCardRevealAt();
            if (revealAt !== null) emitSignal({ kind: "card", delayMs: Math.max(0, revealAt - Date.now()) });
          }
        }
      }),
    [onEvent, store, chat, showPeopleToast],
  );
  // 내보내기 투표가 늘면 한 번 알린다. 대상에게는 서버가 투표가 있다는 것도 보내지 않는다
  const expel = view?.me.expel;
  const expelSeen = useRef<ReadonlyMap<number, number>>(new Map());
  useEffect(() => {
    const before = expelSeen.current;
    expelSeen.current = new Map(expel?.map((v) => [v.seat, v.n]));
    const grown = expel?.find((v) => v.mine !== true && v.n > (before.get(v.seat) ?? 0));
    const name = grown && view?.players.find((p) => p.seat === grown.seat)?.nickname;
    if (grown && name !== undefined) showPeopleToast(`${name}님 내보내기 투표 ${grown.n}/${grown.need}`, "deny", 3000);
  }, [expel, view?.players, showPeopleToast]);

  // 게임이 시작되어 로비를 떠날 때: 마지막 로비 view 로 Lobby 를 EXIT_CURTAIN_MS(dur-med) 동안 더 그려 맵을 night-900 으로 덮은 뒤 v1.0 단계 화면으로 넘어간다.
  // 모션 줄이기면 가림막 없이 바로 넘어간다. 대기실로 돌아오거나 로비 밖에서 로비 밖으로 가는 전환에는 없다.
  const reducedMotion = useReducedMotion();
  const [lastView, setLastView] = useState<RoomView | null>(view);
  const [curtain, setCurtain] = useState<RoomView | null>(null);
  if (view !== lastView) {
    setLastView(view);
    if (view === null || view.phase === "lobby") {
      if (curtain !== null) setCurtain(null);
    } else if (lastView?.phase === "lobby" && !reducedMotion) {
      setCurtain(lastView);
    }
  }
  useEffect(() => {
    if (curtain === null) return;
    const timer = setTimeout(() => setCurtain(null), EXIT_CURTAIN_MS);
    return () => clearTimeout(timer);
  }, [curtain]);
  // 지금 화면에 그리는 view: 가림막 동안은 마지막 로비 view 다.
  const shown = curtain ?? view;

  // 방을 보여 주는 동안 화면이 꺼지지 않게 한다(D-12, P5-7 기본값: 대기실 포함 — 꺼지면 소켓이 끊겨 친구에게 "나갔다" 로 보인다).
  useWakeLock(view !== null && view.phase !== "ended" && status !== "replaced" && status !== "failed" && status !== "removed");

  // 소리(12-07): 방 화면이 보이는 동안 제스처 resume·탭 가시성을 이어 주고, 소리 단추를 한 번 그린다. 소리 설정은 서버로 가지 않는다.
  const [soundHook] = useState(soundHookOn);
  // 12-08: 같은 훅이 view 차이(공개 필드만)를 소리 감독에 넣는다. 연결 번호가 바뀐 렌더는 침대만 낸다.
  // 12-09: 밤 큐의 갈림 불리언 하나. 시각 맥박(TensionVignette)이 실제로 큐를 내는 조건과 같은 식(GameMap 의 nightDark && !reducedMotion).
  // 소리 쪽에는 이 불리언만 간다 — 역할 값은 가지 않고, 두 갈래의 소리 id·큐 개수는 같다(LS-3).
  const visualCues = view !== null && nightDarkOf(view) && !reducedMotion;
  // 편지의 시작 시각만 보내 인장 소리를 시각 연출에 맞춘다.
  const sound = useSound({
    active: view !== null,
    hook: soundHook,
    view,
    epoch: connection.epoch,
    offset: connection.offset,
    visualCues,
    kill: killFx,
    letterAt: letter?.t0 ?? null,
    policeCard: policeResult?.id ?? null,
  });

  // 사회자 알림음(14-03, HOST-02): 자막 띠가 그리는 view(본문과 같은 curtain ?? view)의 단계가 바뀐 프레임에 신호 하나({ kind: "host" }, 인자 없음).
  // 처음 마운트·연결 번호(epoch)가 바뀐 첫 프레임·같은 단계 안 변화·낮 시작 → 토론은 hostChimeOf 가 거른다. 띠가 없는 화면(쉬는 사람·안내)은 이전 단계만 갱신하고 보내지 않는다.
  // 기존 prevPhase(대기실 복귀 비움)와 별개의 ref 다. 소리 끄기·잠김은 엔진이 따른다.
  const bandPhase = shown !== null && !shown.resting && status !== "replaced" && status !== "failed" ? shown.phase : null;
  const shownPhase = shown?.phase;
  const hostPrev = useRef<{ phase: PhaseId; epoch: number } | null>(null);
  useEffect(() => {
    if (shownPhase === undefined) return;
    const prev = hostPrev.current;
    hostPrev.current = { phase: shownPhase, epoch: connection.epoch };
    if (bandPhase === null || prev === null) return;
    if (hostChimeOf(prev.phase, shownPhase, prev.epoch !== connection.epoch)) emitSignal({ kind: "host" });
  }, [shownPhase, bandPhase, connection.epoch]);

  // 대기실·배정 동안 직업 그림 4종 전부와 낮 배경을 미리 받아 둔다.
  // 어떤 역할인지와 무관하게 같은 요청 패턴이다(Pattern 13 ②, Pitfall 20).
  const phase = view?.phase;
  // 대기실로 돌아오면(테스트 방 되돌리기·다시 하기) 지난 판의 줄을 비운다. 판정은 "직전 단계가 대기실이 아니고 지금 대기실"이다 —
  // 처음 들어오는 대기실이나 대기실에서 대기실(같은 판)은 비우지 않는다. setContext 보다 먼저 선언해 같은 커밋에서 비운 뒤 문맥을 넣는다.
  const prevPhase = useRef<PhaseId | undefined>(undefined);
  useEffect(() => {
    const prev = prevPhase.current;
    prevPhase.current = phase;
    if (phase === "lobby" && prev !== undefined && prev !== "lobby") {
      chat.reset();
    }
  }, [phase, chat]);
  // 판 번호(round)가 바뀐 view(다시 하기, 결정 D-26)는 처음 접속한 것처럼 그린다: 보관한 채팅·결과 기록·월드 저장소를 비운다(이전 판 흔적 0, T-11-39).
  // 처음 받은 view 에는 하지 않는다. 월드는 서버 snap 이 통째로 바꾸므로 그 snap 이 이미 와 있으면 건드리지 않는다. setContext 보다 먼저 선언해 같은 커밋에서 비운 뒤 문맥을 넣는다.
  const prevRound = useRef<number | undefined>(undefined);
  const snapsSeen = useRef(0);
  useEffect(() => {
    if (view === null) return;
    const round = view.round ?? 1;
    const before = prevRound.current;
    prevRound.current = round;
    const freshSnap = worldSnaps.current !== snapsSeen.current;
    snapsSeen.current = worldSnaps.current;
    if (before === undefined || before === round) return;
    chat.reset();
    if (!freshSnap) store.reset();
  }, [view, chat, store]);
  // view 가 바뀔 때마다 단계 키·내 채널·연결 epoch 를 알린다(셋 중 하나가 바뀌면 저장소가 입력 중을 끈다).
  const chatEpoch = connection.epoch;
  useEffect(() => {
    if (view === null) return;
    const day = view.day?.n;
    chat.setContext({ pk: phaseKey({ phase: view.phase, day, round: view.round }), channel: view.me.chat ?? null, epoch: chatEpoch });
  }, [chat, view, chatEpoch]);
  // 같은 접속에서 단계가 바뀌어 온 직전 단계. 역할 확인 → 낮 시작으로 DayBeat 이 새로 마운트될 때 문구·배경 전환의 근거다(재접속·처음엔 null).
  const arrivedFrom = usePhaseArrival(phase, connection.epoch);
  const myAnimal = ownAnimalOf(view);
  useEffect(() => {
    if (phase === "lobby" || phase === "assigning") preloadRoleAssets(myAnimal);
  }, [phase, myAnimal]);
  // 맵 청크(three)는 역할 확인에서 낮 시작으로 넘어가기 전에 받아 둔다 — 낮 화면이 열릴 때 검은 화면이 단계 시간을 먹지 않게 한다(UI Considerations #32).
  useEffect(() => {
    if (phase === "assigning" || phase === "roleReveal") preloadWorld();
  }, [phase]);
  // 낮 토론에 들어서면 투표 단계가 쓸 해질녘 배경 하나를 미리 받는다(P-17). 어떤 역할이든 같은 요청 하나다(Pitfall 20).
  useEffect(() => {
    if (phase === "discussion") preloadDuskAssets();
  }, [phase]);

  // 역할 카드 시트(결정 0026): 열림·선택 탭과 "카드가 앞면이 된 적이 있는가" 는 단계 switch 밖에서 쥔다 —
  // 단계 화면이 바뀌어도 시트가 살아 있어야 한다(Pitfall 19 ⑧, UI-SPEC D).
  const [roleCard, setRoleCard] = useState<{ open: boolean; tab: RoleCardTab }>({ open: false, tab: "role" });
  const [gameMenu, setGameMenu] = useState<"menu" | "people" | "settings" | "leave" | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const returnToMenu = useRef(false);
  const [seenFront, setSeenFront] = useState(false);
  const onSeenFront = useCallback(() => setSeenFront(true), []);

  // 읽은 일지 수: 폰에는 이 개수만 남긴다. 기록 내용은 서버 view(me.records) 에서만 온다(가정 A4, T-03.1-32).
  // 활동 기록 탭이 보이는 순간 현재 길이로 올려 버튼 점·탭 점이 함께 사라지고, 그때 안 읽었던 만큼이 이 시트를 닫을 때까지 NEW 로 남는다(D-11).
  const recordsLen = view?.me.records?.length ?? 0;
  const [seen, setSeen] = useState(() => loadSeenCount(code));
  const [newCount, setNewCount] = useState(0);
  const showBack = view?.phase === "roleReveal" && !seenFront;
  const activityVisible = roleCard.open && roleCard.tab === "activity" && !showBack;
  // 탭이 보이는 동안은 안 읽은 것이 없다(효과가 읽음으로 올리기 전 한 번의 그리기에도 점이 깜빡이지 않게).
  const unread = activityVisible ? 0 : unseenCount(recordsLen, seen);
  useEffect(() => {
    if (!activityVisible) return;
    const fresh = unseenCount(recordsLen, seen);
    if (fresh === 0) return;
    setNewCount((c) => c + fresh);
    setSeen(recordsLen);
    saveSeenCount(code, recordsLen);
  }, [activityVisible, recordsLen, seen, code]);
  const closeRoleCard = () => {
    setRoleCard({ open: false, tab: "role" });
    setNewCount(0);
  };

  // 투표가 실제로 열리는 순간에만 가림막이 되는 메뉴와 역할 카드를 접는다.
  const me = shown?.players.find((player) => player.seat === shown.me.seat);
  const voteIsOpen = shown !== null && !shown.resting && introAt === undefined && me !== undefined && isAlive(me)
    && voteOpenOf(shown);
  const voteWindow = voteIsOpen ? phaseKey({ phase: shown.phase, day: shown.day?.n, round: shown.round }) : null;
  useLayoutEffect(() => {
    if (voteWindow === null) return;
    setGameMenu((open) => open === "menu" ? null : open);
    setRoleCard((card) => card.open ? { open: false, tab: "role" } : card);
    setNewCount(0);
  }, [voteWindow]);

  // 새 판(대기실·배정)으로 돌아가면 앞면을 본 적 없는 상태로 되돌리고 시트를 닫는다.
  // 읽은 개수도 0 으로 되돌린다 — 같은 방 코드로 새 판이 열려도 옛 값이 남지 않는다.
  useEffect(() => {
    if (phase === "lobby" || phase === "assigning") {
      setGameMenu(null);
      setSeenFront(false);
      setRoleCard({ open: false, tab: "role" });
      setNewCount(0);
      setSeen(0);
      saveSeenCount(code, 0);
    }
  }, [phase, code]);

  // 테스트 방 방장 도구(결정 0022): 방장 본인 view 의 me.testMode 가 있을 때만 [테스트] 버튼과 시트가 있다.
  // 시트는 대기실에서도 쓰므로(내 직업 고르기) 대기실·배정 진입 효과에서 닫지 않는다 — 단계가 바뀌어도 열린 채다.
  const [testOpen, setTestOpen] = useState(false);
  // 판이 끝나면 열려 있던 역할 카드·테스트 시트를 닫는다 — 결과 화면에는 두 버튼이 없고, 열린 시트가 [처음으로] 를 가리지 않게 한다(UI-SPEC 11, 04-25).
  useEffect(() => {
    if (phase === "ended") {
      setGameMenu(null);
      setRoleCard({ open: false, tab: "role" });
      setNewCount(0);
      setTestOpen(false);
    }
  }, [phase]);
  const testTools = view?.me.isHost === true && testFeaturesEnabled(view.me);

  // 쫓겨난 이유별 화면은 App 이 고른다(오류 화면·링크 참가 화면).
  // 방장 내보내기는 대기실에서만 된다. 판 중에 온 kicked 는 참가자 투표다(결정 0135).
  const inLobby = phase === undefined || phase === "lobby";
  useEffect(() => {
    if (status === "removed") onExit(removedReason === "kicked" && !inLobby ? "votedOut" : removedReason ?? "room_closed");
  }, [status, removedReason, inLobby, onExit]);

  const inGame = shown !== null && (MAP_PHASES.has(shown.phase) || shown.phase === "roleReveal" || shown.phase === "keyword");
  // 산 사람이 판 도중에 나가면 탈락이다(결정 0130). 구경하던 사람과 대기실·결과에서는 그냥 나간다
  const dropsOut = shown !== null && shown.phase !== "lobby" && shown.phase !== "ended" && shown.players.some((p) => p.seat === shown.me.seat && isAlive(p));
  const menuAvailable = shown !== null && (inGame || shown.phase === "lobby" || shown.phase === "ended" || shown.phase === "assigning") && !shown.resting && status !== "replaced" && status !== "failed";
  useEffect(() => {
    if (!menuAvailable && gameMenu !== null) setGameMenu(null);
    if (gameMenu !== null || roleCard.open || !returnToMenu.current) return;
    returnToMenu.current = false;
    menuButton.current?.focus({ preventScroll: true });
  }, [gameMenu, menuAvailable, roleCard.open]);
  // 휴대폰 뒤로 가기도 같은 나가기 확인을 띄운다(1-3)
  useBackGuard(menuAvailable, () => {
    setRoleCard((s) => (s.open ? { ...s, open: false } : s));
    setGameMenu("leave");
  });
  const menuAction = (
    <button
      ref={menuButton}
      type="button"
      className="mf-btn mf-game-menu"
      data-game-menu=""
      aria-label={unread > 0 ? "메뉴, 새 기록" : "메뉴"}
      aria-haspopup="dialog"
      aria-expanded={gameMenu !== null}
      onClick={() => {
        returnToMenu.current = true;
        setGameMenu("menu");
      }}
    >
      <V2Icon name="menu" size={23} />
      {unread > 0 ? <span className="mf-rolecard-btn__dot" aria-hidden="true" /> : null}
    </button>
  );

  // 위쪽 바처럼 장면에 빈 왼쪽 위가 없는 단계(역할 확인)에서는 [테스트] 가 [역할 카드] 왼쪽 같은 칸에 놓인다.
  const testButton = testTools ? <TestToolsButton onOpen={() => setTestOpen(true)} /> : null;
  const withTest = (buttons: ReactNode) =>
    testButton ? (
      <>
        {testButton}
        {buttons}
      </>
    ) : (
      buttons
    );

  return (
    <div ref={roomRef} className="mf-root mf-room">
      {view && banner !== "hidden" && <ReconnectBanner mode={banner} floating={shown?.phase === "lobby"} />}
      {shown && !shown.resting && status !== "replaced" && status !== "failed" ? (
        <HostBand view={shown} offset={connection.offset} cardSeen={seenFront} epoch={connection.epoch} headerGauge />
      ) : view && sound.supported ? (
        // 쉬는 사람·안내 화면에는 띠가 없다(T-14-04). 소리 단추만 옛 자리의 독으로 둔다
        <HostDock sound={sound} />
      ) : null}
      <div className="mf-room__body">{renderBody()}</div>
      <UpdateNotice idle={shown?.phase === "lobby" || shown?.phase === "ended"} />
      {menuAvailable && gameMenu === "menu" ? (
        <Sheet label="게임 메뉴" centered showClose className="mf-room-menu" onClose={() => setGameMenu(null)}>
          <div className="mf-room-menu__header">
            <h2 className="mf-t-heading mf-room-menu__title">게임 메뉴</h2>
            {sound.supported ? <SoundButton sound={sound} /> : null}
          </div>
          <div className="mf-room-menu__actions">
            {inGame ? (
              <Button variant="secondary" className="mf-room-menu__row" data-game-menu-role="" icon={<Icon name="card" size={22} />} onClick={() => {
                setGameMenu(null);
                setRoleCard({ open: true, tab: "role" });
              }}>
                <span>내 직업</span><V2Icon name="chevronRight" size={18} />
              </Button>
            ) : null}
            <Button variant="secondary" className="mf-room-menu__row" data-game-menu-settings="" icon={<V2Icon name="more" size={22} />} onClick={() => setGameMenu("settings")}>
              <span>설정</span><V2Icon name="chevronRight" size={18} />
            </Button>
            {otherPeople(shown).length > 0 ? (
              <Button variant="secondary" className="mf-room-menu__row" data-game-menu-people="" icon={<V2Icon name="users" size={22} />} onClick={() => setGameMenu("people")}>
                <span>신고·차단</span><V2Icon name="chevronRight" size={18} />
              </Button>
            ) : null}
            <Button variant="secondary" className="mf-room-menu__row" data-game-menu-leave="" icon={<Icon name="exit" size={22} />} onClick={() => setGameMenu("leave")}>
              <span>방 나가기</span><V2Icon name="chevronRight" size={18} />
            </Button>
          </div>
        </Sheet>
      ) : null}
      {menuAvailable && gameMenu === "settings" ? <SettingsSheet sound={sound} onClose={() => setGameMenu("menu")} /> : null}
      {menuAvailable && gameMenu === "people" ? (
        <PeopleSheet view={shown} canSend={connection.canSend} send={connection.send} muted={muted.seats} onMute={muted.toggle} onClose={() => setGameMenu(null)} />
      ) : null}
      {peopleToast.text !== "" ? <TopToast {...peopleToast} /> : null}
      {menuAvailable && gameMenu === "leave" ? (
        <ConfirmSheet title={dropsOut ? "나가면 탈락이에요" : "방에서 나갈까요?"} confirmLabel="나가기" centered keepBackdrop className="mf-room-menu" confirmDisabled={!connection.canSend} onClose={() => setGameMenu(null)} onConfirm={() => {
          if (connection.send({ t: "leave" }) !== false) onExit("left");
        }} />
      ) : null}
      {view && roleCard.open ? (
        // 역할 확인에서 앞면을 본 적이 없을 때만 뒷면. 낮부터는 항상 앞면 내용이다(D-19 의 취지).
        <RoleCardSheet
          view={view}
          showBack={showBack}
          tab={roleCard.tab}
          onTab={(tab) => setRoleCard((s) => ({ ...s, tab }))}
          unread={unread}
          newCount={newCount}
          keepBackdrop
          onClose={closeRoleCard}
        />
      ) : null}
      {view && testTools && testOpen ? (
        <TestToolsSheet view={view} canSend={connection.canSend} send={connection.send} onClose={() => setTestOpen(false)} />
      ) : null}
      {view && (
        <p className="mf-sr-only" data-room-announcement="" aria-live="polite">
          {view.resting ? READY_TEXT.rest : (PHASE_ANNOUNCE[view.phase]?.(view) ?? "")}
        </p>
      )}
    </div>
  );

  function renderBody() {
    if (status === "replaced") {
      return (
        <main className="mf-room__notice">
          <h1 className="mf-t-heading">다른 창에서 이 방에 들어갔어요</h1>
          <Button variant="primary" onClick={connection.reconnect}>
            다시 연결
          </Button>
          <Button variant="secondary" onClick={() => onExit("replaced")}>
            처음으로
          </Button>
        </main>
      );
    }

    if (status === "failed") {
      return (
        <main className="mf-room__notice">
          <h1 className="mf-t-heading">연결할 수 없어요</h1>
          <Button variant="primary" onClick={connection.retry}>
            다시 시도
          </Button>
          <Button variant="secondary" onClick={() => onExit("gaveUp")}>
            처음으로
          </Button>
        </main>
      );
    }

    if (!view) return connecting();

    // 쉬는 사람(11-12, D-3): 단계와 무관하게 BenchView 하나만 본다. 서버가 준 자기 한 줄 view 라 PreGame·GameMap 은 마운트하지 않는다(T-11-40)
    if (view.resting) {
      return (
        <div key="bench" className="mf-phase-enter">
          <BenchView view={view} store={store} send={connection.send} canSend={connection.canSend} offset={connection.offset} epoch={connection.epoch} onExit={() => onExit("left")} />
        </div>
      );
    }

    // 화면은 서버가 정한 단계만 따른다. key 가 장면이라 장면이 바뀔 때만 새로 나타난다(phase-enter 300ms).
    // 가림막 동안은 마지막 로비 view 와 로비 키를 그대로 써 Lobby·맵이 다시 마운트되지 않는다.
    const current = curtain ?? view;
    return (
      <div key={sceneKey(current.phase, current.map)} className="mf-phase-enter">
        {renderPhase(current)}
      </div>
    );
  }

  // 서버 연결 전이거나 이 번들이 모르는 단계 이름을 받았을 때(옛 번들, RESEARCH A6) 같은 안내 화면이다.
  function connecting() {
    return (
      <main className="mf-room__notice">
        <p className="mf-t-body mf-t-muted">연결 중…</p>
      </main>
    );
  }

  function renderPhase(view: RoomView) {
    const embedded = view.map === "bar";
    const introActive = introAt !== undefined;
    const opening = view.phase === "assigning" ? (
      <Assigning view={view} menuButton={menuAction} embedded={embedded} />
    ) : view.phase === "keyword" ? (
      <Keyword view={view} offset={connection.offset} epoch={connection.epoch} myRoleButton={withTest(menuAction)} send={connection.send} canSend={connection.canSend && !introActive} onEvent={connection.onEvent} embedded={embedded} introActive={introActive} />
    ) : view.phase === "roleReveal" ? (
      <RoleReveal view={view} offset={connection.offset} epoch={connection.epoch} myRoleButton={withTest(menuAction)} onSeenFront={onSeenFront} send={connection.send} canSend={connection.canSend && !introActive} embedded={embedded} introActive={introActive} />
    ) : undefined;
    if (opening !== undefined && !embedded) return (
      <PreGame view={view} store={store} send={connection.send} canSend={connection.canSend} offset={connection.offset} onLeave={() => onExit("gaveUp")}>
        {opening}
        {introAt !== undefined ? <PhaseIntro key={introAt} view={view} startsAt={introAt} offset={connection.offset} /> : null}
      </PreGame>
    );

    switch (view.phase) {
      case "lobby":
        return (
          <Lobby
            view={view}
            send={connection.send}
            canSend={connection.canSend}
            epoch={connection.epoch}
            store={store}
            chat={chat}
            offset={connection.offset}
            bannerVisible={banner !== "hidden"}
            exiting={curtain !== null}
            practice={practiceOn}
            onPracticeStarted={endPractice}
            onLeave={() => onExit("left")}
            testButton={testButton}
            menuButton={menuAction}
          />
        );
      case "assigning":
      case "roleReveal":
      case "keyword":
      case "dayAnnounce":
      case "discussion":
      case "nomination":
      case "runoff":
      case "showdown":
      case "defense":
      case "verdict":
      case "execution":
      case "answerReveal":
      case "night":
      case "morning":
        return (
          <GameMap
            view={view}
            send={connection.send}
            canSend={connection.canSend}
            offset={connection.offset}
            store={store}
            chat={chat}
            headerAction={menuAction}
            opening={opening}
            firstGameGuide={firstGameGuide}
            pauseGuide={gameMenu !== null || roleCard.open || testOpen}
            introAt={introAt}
            testButton={testButton}
            announce={announce}
            deny={deny}
            fading={fading}
            killFx={killFx}
            policeResult={policeResult}
            letter={letter}
            onEvent={connection.onEvent}
            epoch={connection.epoch}
            onLeave={() => onExit("gaveUp")}
          />
        );
      case "ended":
        // 결과는 서버가 ended 에서만 모두에게 같게 싣는다(D-17). 없는 프레임(옛 서버 등)은 안내 화면으로 안전하게 폴백한다.
        if (!view.result) return connecting();
        const resultView = { ...view, result: view.result };
        const leaveResult = () => onExit("left");
        if (view.map === "bar") return (
          <GameMap
            view={view}
            send={connection.send}
            canSend={connection.canSend}
            offset={connection.offset}
            store={store}
            chat={chat}
            headerAction={menuAction}
            ending={{ view: resultView, arrivedFrom, onExit: leaveResult }}
            epoch={connection.epoch}
            onLeave={leaveResult}
          />
        );
        return (
          <ResultScreen
            view={resultView}
            store={store}
            chat={chat}
            send={connection.send}
            canSend={connection.canSend}
            offset={connection.offset}
            epoch={connection.epoch}
            onExit={leaveResult}
            arrivedFrom={arrivedFrom}
            menuButton={menuAction}
          />
        );
      default:
        return connecting();
    }
  }
}
