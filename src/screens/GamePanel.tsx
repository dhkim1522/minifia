import { useEffect, useId, useLayoutEffect, useRef } from "react";
import type { ReactNode, RefObject } from "react";
import { isAlive } from "../../shared/game/alive";
import { MAP_PHASES } from "../../shared/game/movement";
import type { ClientMessage, RoomView } from "../../shared/protocol";
import { Button } from "../components/Button";
import { GameDock } from "../components/GameDock";
import type { PeopleAction } from "../components/GameDock";
import type { TableControlsProps } from "../components/TableControls";
import { PhaseEvent } from "../components/PhaseEvent";
import { RoomChatDock } from "../components/v2/RoomChatDock";
import type { RoomChatBinding, RoomChatDockProps } from "../components/v2/RoomChatDock";
import { FaceList } from "../components/v2/FaceList";
import { V2Icon } from "../components/v2/V2Icon";
import { voteOpenOf } from "../game/dayScene";
import { hostLineOf } from "../game/hostLine";
import { faceSrc } from "../net/assets";
import { playerColor } from "../game/playerIdentity";
import { useViewChoice } from "../net/useViewChoice";
import type { ChatStore } from "../net/chatStore";
import "../styles/event-choices.css";

/** 마피아가 아직 의견을 모으지 못해 쪽지를 쓸 수 없는 까닭 */
export const NOTE_WAIT_TEXT = "모두 같은 사람을 고르면 쓸 수 있어요";

export interface GamePanelProps {
  view: RoomView;
  introActive?: boolean;
  /** 보냈으면 true, 소켓이 닫혀 못 보냈으면 false. 반환값이 없는 함수(void)는 보낸 것으로 본다 */
  send: (msg: ClientMessage) => boolean | void;
  /** 연결이 열려 있어 서버로 보낼 수 있는가 */
  canSend: boolean;
  binding: RoomChatBinding;
  /** 채팅에 키보드가 열려 있으면 텍스트 입력을 우선한다. */
  kbOpen?: boolean;
  /** 유언·쪽지 시트가 키보드 위 자리를 차지해 패널을 가린다(패널 + 시트가 보이는 높이를 넘을 때, UI-SPEC 282행) */
  veiled?: boolean;
  /** 서버가 행동을 거절한 횟수. 늘어나면 내 낙관적 눌림을 서버 값으로 되돌린다(새 view 가 오지 않아도) */
  rejected?: number;
  /** 경찰·의사가 얼굴을 눌러 pick 을 보낸 직후에 부른다. 화면 틀이 "보낸 선택" 을 기억해 거절 응답을 그 선택의 거절로 읽는다 */
  onNightPickSent?: (target: number) => void;
  /** [유언] 버튼(밤 시민·경찰·의사의 행동 줄)이 시트를 연다. opener 는 닫을 때 초점이 돌아갈 버튼 */
  onOpenWill?: (opener: HTMLElement | null) => void;
  /** 유언 시트가 열려 있는가 — [유언] 버튼의 눌림 */
  willOpen?: boolean;
  /** 밤 마피아의 [쪽지] 버튼이 쪽지 시트를 연다 */
  onOpenNote?: (opener: HTMLElement | null) => void;
  /** 아직 쓸 수 없는 [쪽지]를 눌렀다: 이유를 알린다 */
  onNoteBlocked?: () => void;
  /** 쪽지 시트가 열려 있는가 */
  noteOpen?: boolean;
  /** 쪽지를 쓸 수 있는가(서버가 확정을 알렸다, me.nightSure) */
  noteReady?: boolean;
  /** 저장된 유언이 있는가 — 깃펜 점(본인에게만) */
  willSaved?: boolean;
  /** 빛남(14-04): 지금 빛나야 할 도구. 부르는 쪽(GameMap)이 callTargetsOf 로 정하고 시트·키보드·이미 씀을 거른 결과만 준다. 없으면 빛 없음 */
  call?: { chat?: boolean; faces?: ReadonlySet<number> };
  /** 빛나는 도구를 썼다(입력칸 포커스·첫 글·[유언] 엶·얼굴 고름). 기존 동작 뒤에 부르고 동작을 막지 않는다 */
  onCallUsed?: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  panelRef?: RefObject<HTMLElement | null>;
  suspect?: RoomChatDockProps["suspect"];
  tableControls?: ReactNode;
  dock?: { chatStore: ChatStore; peopleAction?: PeopleAction; roster: TableControlsProps };
  answerPresentation?: ReactNode;
  /** 전날 결과가 잠깐 보이는 동안에는 밤 선택을 같은 자리에 겹쳐 놓지 않는다. */
  pauseNightEvent?: boolean;
}

/**
 * 원탁에서 사람을 고르는 조작과 채팅·상시 도구는 모두 화면 아래에 둔다.
 * 눌림은 서버 view 가 기준이고, 내가 누른 즉시 바뀌는 것은 내 눌림 표시 하나뿐이다. 숫자는 서버 집계를 표시한다.
 */
export function GamePanel({ view, introActive = false, send, canSend, binding, kbOpen = false, veiled = false, rejected = 0, onNightPickSent, onOpenWill, willOpen = false, onOpenNote, onNoteBlocked, noteOpen = false, noteReady = false, willSaved = false, call, onCallUsed, inputRef, panelRef, suspect, tableControls, dock, answerPresentation, pauseNightEvent = false }: GamePanelProps) {
  const presenting = answerPresentation !== undefined;
  // 거절이 오면 서버 값으로 되돌린다. 처음 그릴 때(거절 0)는 아무것도 하지 않는다.
  // 밤 경찰·의사의 선택(NIGHT-09): 내가 누른 얼굴은 즉시 눌린 모양이 되고 서버 view(me.pick)가 오면 서버 값이 이긴다.
  // 시민은 같은 자리에서 가장 의심되는 사람을 고른다(결정 0131) — 네 역할의 밤 화면이 같은 모양이다.
  const serverNightPick = view.me.role === "citizen" ? view.me.guess?.target : view.me.pick;
  const [nightPick, chooseNightPick] = useViewChoice<number | undefined>(view, serverNightPick);
  const seenRejects = useRef(rejected);
  useEffect(() => {
    if (seenRejects.current === rejected) return;
    seenRejects.current = rejected;
    chooseNightPick(serverNightPick);
    // choose 는 렌더마다 새 함수지만 setState 만 부른다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rejected]);

  const me = view.players.find((p) => p.seat === view.me.seat);
  const meAlive = me === undefined || isAlive(me);

  const castingVerdict = view.phase === "verdict" && voteOpenOf(view);
  useLayoutEffect(() => {
    // 쓰던 글은 그대로 저장하고, 생사 투표가 열릴 때 키보드만 내려 선택지를 드러낸다.
    const field = inputRef?.current;
    if (castingVerdict && field === document.activeElement) field?.blur();
  }, [castingVerdict, inputRef]);

  // 행동 대상판은 내 카드를 보여 주며, 의사만 자신을 보호 대상으로 선택할 수 있다.
  // 채팅 패널은 서버가 보낸 view.me.chat 이 그 채널일 때만 그린다(서버 값이 기준, T-08-47). 산 마피아의 밤 채팅은 그리지 않는다.
  const night = view.phase === "night";
  const myRole = view.me.role;
  const nightFaces = night && meAlive && myRole !== undefined;
  const chatChannelOk = !night || view.me.chat === "ghost";
  const nightPlayers = nightFaces ? view.players.filter(isAlive).sort((a, b) => a.seat - b.seat) : [];
  const nightAllies = new Set(myRole === "mafia" ? view.me.allies : undefined);
  const nightSeats = new Set(nightPlayers
    .filter((p) => (myRole === "doctor" || p.seat !== view.me.seat) && !nightAllies.has(p.seat))
    .map((p) => p.seat));
  const selectedNightSeat = nightPick !== undefined && nightSeats.has(nightPick) ? nightPick : undefined;
  // 마피아의 합의 수단(결정 0074): 서버가 산 마피아 본인에게만 보낸 집계를 칸 안 작은 배지로 그린다. 다른 역할 view 에는 값이 없고 읽지도 않는다.
  const tally = new Map<number, number>();
  if (nightFaces && myRole === "mafia") for (const t of view.me.nightTally ?? []) if (t.n >= 1) tally.set(t.seat, t.n);
  const pickFace = (seat: number): void => {
    if (!canSend || !nightSeats.has(seat) || seat === selectedNightSeat) return;
    if (send({ t: myRole === "citizen" ? "guess" : "pick", target: seat }) === false) return; // 소켓이 닫혀 못 보냈으면 눌림도 바꾸지 않는다
    if (myRole !== "citizen") onNightPickSent?.(seat);
    chooseNightPick(seat);
    onCallUsed?.();
  };
  const nightTitle = myRole === "police" ? "누구를 조사할까요?" : myRole === "doctor" ? "누구를 살릴까요?" : myRole === "mafia" ? "누구를 노릴까요?" : "누가 마피아 같아요?";
  const nightAction: PeopleAction | undefined = dock && !introActive && !pauseNightEvent && nightPlayers.length > 0 ? {
    kind: "night",
    title: nightTitle,
    roster: {
      self: nightPlayers.find((player) => player.seat === view.me.seat),
      players: nightPlayers.filter((player) => player.seat !== view.me.seat),
      pick: {
        seats: nightSeats,
        ...(selectedNightSeat !== undefined ? { mine: selectedNightSeat } : {}),
        ...(!canSend || willOpen || noteOpen ? { disabled: true } : {}),
        label: (name) => `${name} 고르기`,
        group: nightTitle,
        onPick: pickFace,
      },
      night: {
        allies: nightAllies,
        tally,
        ...(myRole === "mafia" && view.me.nightSure !== undefined ? { sure: view.me.nightSure } : {}),
        ...(call?.faces !== undefined ? { callSeats: call.faces } : {}),
      },
      notes: dock.roster.notes,
      myNoteTarget: dock.roster.myNoteTarget,
      suspectHold: dock.roster.suspectHold,
      onChoose: pickFace,
    },
  } : undefined;

  // 재즈 바의 밤에는 하단 더 보기에서 유언을 연다. 독립 패널은 기존의 역할별 방식을 사용한다.
  // 채팅 입력줄이 있는 화면(낮·아침)은 깃펜, 산 사람 + 지도 단계에만(유령·로비·역할 확인에는 없다, UI-SPEC 281·286행)
  // 최후 변론에는 지목당한 사람만 말한다(결정 0130). 나머지는 입력줄이 잠기고, 유언은 아무도 쓰지 못한다.
  // 정답 공개 동안 답안 카드에 공간을 내어 주고 채팅과 도구를 닫는다.
  const defense = view.phase === "defense";
  const answerReveal = view.phase === "answerReveal";
  const defending = defense && view.day?.candidate === view.me.seat;
  const chatLocked = (defense && !defending) || answerReveal;
  const discussion = view.phase === "discussion";
  const penOn = meAlive && MAP_PHASES.has(view.phase) && onOpenWill !== undefined && !chatLocked && !defense;
  // 밤에 살아 있는 마피아에게만 만든다. 하단 도크가 있으면 [더 보기]에서 유언과 나란히, 독립 패널에서는 유언 대신 둔다
  const noteOn = nightFaces && myRole === "mafia" && onOpenNote !== undefined;
  const noteHintId = useId();
  const showChat = !answerReveal && !presenting && chatChannelOk;
  // 동작은 채팅과 같은 때만 쓴다 — 산 사람의 밤에는 도구 판에도 단추가 없다.
  const canReact = showChat && !chatLocked;
  const showRoleTool = !presenting && (noteOn || penOn);
  const panelEmpty = !presenting && !showChat && !showRoleTool && !tableControls;

  const sendChat = (text: string): void => {
    binding.onSend?.(text);
    onCallUsed?.();
  };
  const openWillFrom = (opener: HTMLElement | null): void => {
    if (canSend) onOpenWill?.(opener);
    onCallUsed?.();
  };
  const roomChat = (part?: RoomChatDockProps["part"], actions?: ReactNode) => (
    <RoomChatDock
      binding={{ ...binding, ...(binding.onSend && !chatLocked ? { onSend: sendChat } : {}), ...(!canReact ? { emotes: [] } : {}) }}
      kbOpen={kbOpen}
      discussion={discussion}
      locked={chatLocked}
      part={part}
      inputRef={inputRef}
      callInput={call?.chat}
      onInputFocus={onCallUsed}
      suspect={part === undefined ? suspect : undefined}
      will={showChat && penOn ? { open: willOpen, saved: willSaved, request: openWillFrom } : undefined}
      actions={actions}
    />
  );
  const toolVariant = dock ? "secondary" : "icon";
  const roleTool = !showRoleTool ? null : (
    <>
      {noteOn ? (
        <Button variant={toolVariant} aria-label="쪽지" aria-pressed={noteOpen}
          inactive={!noteReady || !canSend} aria-describedby={noteReady ? undefined : noteHintId}
          data-note-button="" icon={<V2Icon name="note" size={22} />} onClick={(event) => {
            if (!canSend) return;
            if (noteReady) onOpenNote?.(event.currentTarget);
            else onNoteBlocked?.();
          }}>
          {dock ? <span>쪽지</span> : null}
        </Button>
      ) : null}
      {penOn && (dock || !noteOn) ? (
        <Button variant={toolVariant}
          aria-label={willSaved ? "유언, 저장됨" : "유언"} aria-pressed={willOpen} inactive={!canSend}
          data-will-button="" data-will-saved={willSaved ? "" : undefined} icon={<V2Icon name="quill" size={22} />}
          onClick={(event) => openWillFrom(event.currentTarget)}>
          {dock ? <span>유언</span> : null}
          {willSaved ? <i className="mv-chat__will-dot" aria-hidden="true" /> : null}
        </Button>
      ) : null}
    </>
  );
  const chatTools = showChat && (penOn || (canReact && binding.onEmote !== undefined && (binding.emotes?.length ?? 0) > 0));
  const channel = view.me.chat ?? null;
  const peopleAction = dock?.peopleAction?.kind === "suspect" ? dock.peopleAction : nightAction ?? dock?.peopleAction;
  const dockPhaseScope = `${view.round ?? 1}:${view.day?.n ?? 0}:${view.phase}`;
  const waitingToNominate = view.phase === "nomination" && dock !== undefined && peopleAction?.kind !== "vote";
  const peek = waitingToNominate && showChat && channel !== null
    ? [...binding.messages].reverse().find((message) => message.kind === "player" && message.ch === channel)
    : undefined;
  const dockTools = !presenting && (chatTools || roleTool)
    ? roomChat("tools", showChat ? undefined : roleTool)
    : null;

  return (
    <>
      {!introActive && (!dock && !pauseNightEvent && nightPlayers.length > 0 ? (
        <PhaseEvent kind="night-action" title={hostLineOf(view)} className="mf-event-choice">
          <FaceList
            faces={nightPlayers.map((p) => ({
              seat: p.seat, name: p.nickname, img: faceSrc(p.seat, p.animal), color: playerColor(p.seat, p.animal),
              self: p.seat === view.me.seat, ally: nightAllies.has(p.seat), disabled: !nightSeats.has(p.seat),
            }))}
            {...(selectedNightSeat !== undefined ? { value: selectedNightSeat } : {})}
            onPick={pickFace}
            label={nightTitle}
            ariaLabel={(name) => `${name} 고르기`}
            {...(canSend ? {} : { disabled: true })}
            {...(call?.faces !== undefined ? { callSeats: call.faces } : {})}
            {...(tally.size > 0 ? { tally } : {})}
            {...(myRole === "mafia" && view.me.nightSure !== undefined ? { sure: view.me.nightSure } : {})}
          />
        </PhaseEvent>
      ) : null)}
      <section
        ref={panelRef}
        inert={introActive && !dock}
        data-phase-panel-paused={introActive ? "" : undefined}
        className={`mf-game__panel${dock ? " mf-game__panel--dock" : showChat ? " mf-game__panel--chat" : ""}${!dock && panelEmpty ? " mf-game__panel--empty" : ""}`}
        data-world-panel=""
        data-answer-panel={presenting ? "" : undefined}
        {...(veiled ? { "data-will-hide-panel": "true" } : {})}
      >
        {!dock ? tableControls : null}
        {answerPresentation}
        {dock && (!presenting || suspect !== undefined) ? (
          <GameDock
            scope={`${dockPhaseScope}:${peopleAction?.title ?? ""}`}
            phaseScope={dockPhaseScope}
            initialPane={peopleAction && !(peopleAction.kind === "guess" && peopleAction.roster.pick?.mine !== undefined) ? "people" : discussion || defending ? "chat" : "closed"}
            preserveWriting={view.phase === "nomination"}
            keepLooking={view.phase === "nomination" || (night && nightPlayers.length > 0)}
            keepToolsOpen={willOpen || noteOpen}
            paused={introActive}
            inputRef={inputRef}
            chatStore={dock.chatStore}
            {...(peopleAction ? { peopleAction } : {})}
            channel={channel}
            mySeat={view.me.seat}
            latest={peek}
            chat={showChat ? roomChat("chat") : null}
            people={dock.roster}
            tools={dockTools}
          />
        ) : showChat ? roomChat() : roleTool ? <div className="mf-room-toolbar">{roleTool}</div> : null}
        {noteOn && !noteReady ? (
          <span id={noteHintId} className="mf-sr-only">{NOTE_WAIT_TEXT}</span>
        ) : null}
      </section>
    </>
  );
}
