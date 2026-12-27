import type { PublicPlayer } from "../../shared/protocol";
import { SUSPECT_TEXT } from "../game/suspectView";
import { Choice } from "./Choice";
import { PlayerName } from "./PlayerName";
import { PlayerPortrait } from "./PlayerPortrait";
import { V2Icon } from "./v2/V2Icon";
import type { WorldPick } from "./WorldStage";

export const SUSPECT_HOLD_MS = 700;
const SUSPECT_PROGRESS_DELAY_MS = 180;

export interface TableControlsProps {
  players: readonly PublicPlayer[];
  self?: PublicPlayer | undefined;
  focus?: number;
  selected?: number;
  readOnly?: boolean;
  pick?: WorldPick;
  notes?: ReadonlyMap<number, readonly number[]>;
  myNoteTarget?: number | undefined;
  suspectHold?: { seats: ReadonlySet<number>; onRelease(seat: number): void };
  holdingSuspect?: number | undefined;
  cards?: boolean;
  pagedPlayers?: readonly PublicPlayer[] | undefined;
  night?: { tally: ReadonlyMap<number, number>; sure?: number; callSeats?: ReadonlySet<number>; allies: ReadonlySet<number> };
  onChoose(seat: number): void;
}

export function TableControls({ players, self, focus, selected, readOnly = false, pick, notes, myNoteTarget, suspectHold, holdingSuspect, cards = false, pagedPlayers, night, onChoose }: TableControlsProps) {
  return (
    <div className={`mf-table-controls${cards ? " mf-table-controls--cards" : ""}`} role="group"
      aria-label={pick?.group ?? "테이블 참가자"} data-table-controls="" data-face-list={night ? "" : undefined}>
      {players.map((player, index) => {
        const seat = player.seat;
        const count = notes?.get(seat)?.length ?? 0;
        const isSelf = self?.seat === seat;
        const isAlly = night?.allies.has(seat) === true;
        const identity = isSelf ? "나" : isAlly ? "동료" : null;
        const badge = identity ?? (player.bot ? "봇" : null); // 동료인 봇은 동료가 먼저다
        const myNote = cards && myNoteTarget === seat;
        const playerName = <PlayerName className="mf-table-controls__name" seat={seat}>{player.bot && !cards ? <span className="mf-table-controls__bot" data-bot-mark=""><V2Icon name="bot" size={12} label="봇" /></span> : null}{player.nickname}{identity !== null && !cards ? ` (${identity})` : ""}</PlayerName>;
        const cardName = index === 0 && pagedPlayers ? (
          <span className="mf-table-controls__name-stack">
            {playerName}
            {pagedPlayers.map((participant) => (
              <span key={participant.seat} className="mf-table-controls__name mf-table-controls__name-space"
                aria-hidden="true" data-measure-name={participant.nickname} />
            ))}
          </span>
        ) : playerName;
        const portrait = cards ? (
          <span className="mf-table-controls__portrait">
            <PlayerPortrait seat={seat} animal={player.animal} variant="participant" />
            {badge !== null ? <span className="mf-table-controls__self-badge" data-bot-mark={identity === null ? "" : undefined} aria-hidden="true">{badge}</span> : null}
          </span>
        ) : <PlayerPortrait seat={seat} animal={player.animal} />;
        const countBadge = count > 0 ? (
          <span className="mf-table-controls__count" data-suspect-mine={myNote ? "" : undefined} aria-hidden="true">
            <V2Icon name={myNote ? "postitFilled" : "postit"} size={11} />{count}
          </span>
        ) : null;
        if (isSelf && pick === undefined) {
          const label = `${player.nickname}, 나${count > 0 ? `, ${SUSPECT_TEXT.count(count)}` : ""}`;
          return (
            <div key={seat} className="mf-choice mf-choice--face mf-table-controls__seat" data-table-seat={seat} data-table-self=""
              role="group" aria-label={label}>
              {portrait}
              {cardName}
              {countBadge}
            </div>
          );
        }
        const tally = night?.tally.get(seat) ?? 0;
        const sure = night?.sure === seat;
        const chooseDisabled = readOnly || (pick !== undefined && (pick.disabled === true || !pick.seats.has(seat)));
        const canHold = cards && identity === null && suspectHold?.seats.has(seat) === true;
        const disabled = chooseDisabled && !canHold;
        const actionName = chooseDisabled ? player.nickname : pick?.label(player.nickname, player.seat) ?? `${player.nickname}님 바라보기`;
        const name = identity !== null ? `${actionName}, ${identity}` : actionName;
        const label = count > 0 ? `${name}, ${SUSPECT_TEXT.count(count)}${myNote ? ", 내가 의심하는 사람" : ""}`
          : sure ? `${name}, 확정` : tally > 0 ? `${name}, ${tally}명 선택` : name;
        const pressed = (pick ? pick.mine : selected ?? focus) === seat;
        // 고를 수 있는 사람은 깜빡이는 금빛, 이미 고른 사람은 밝은 면과 체크로 구별한다
        const call = !chooseDisabled && !pressed && night?.callSeats?.has(seat) === true;
        return (
          <Choice key={seat} kind="face" selected={pressed} call={call} className="mf-table-controls__seat"
            data-face={night && (identity !== null || pick?.seats.has(seat)) ? seat : undefined}
            data-night-ally={isAlly ? "" : undefined}
            data-suspect-holdable={canHold ? "" : undefined}
            data-table-seat={seat} data-table-self={isSelf ? "" : undefined} data-table-readonly={readOnly ? "" : undefined} {...(pick !== undefined && pick.seats.has(seat) ? {
              "data-pick": seat,
              ...(pick.attr ? { [pick.attr]: seat } : {}),
            } : {})}
            aria-label={label} disabled={disabled} inactive={disabled}
            aria-keyshortcuts={canHold ? "Shift+Enter" : undefined}
            onKeyDown={(event) => {
              if (!canHold || !event.shiftKey || event.key !== "Enter" || event.repeat) return;
              event.preventDefault();
              suspectHold?.onRelease(seat);
            }}
            onClick={() => { if (!chooseDisabled) onChoose(seat); }}>
            {portrait}
            {cardName}
            {cards && pressed ? <span className="mv-face__mark" data-mark-icon="check" aria-hidden="true"><V2Icon name="check" size={18} /></span> : null}
            {countBadge}
            {holdingSuspect === seat ? (
              <svg className="mf-table-controls__suspect-progress" data-suspect-hold="" aria-hidden="true">
                <rect x="1.5%" y="1.5%" width="97%" height="97%" rx="11" pathLength="100" style={{
                  animationDelay: `${SUSPECT_PROGRESS_DELAY_MS}ms`,
                  animationDuration: `${SUSPECT_HOLD_MS - SUSPECT_PROGRESS_DELAY_MS}ms`,
                }} />
              </svg>
            ) : null}
            {sure ? <span className="mv-face__count" role="img" aria-label="확정"><V2Icon name="check" size={14} /></span>
              : tally > 0 ? <span className="mv-face__count" aria-hidden="true">{tally}</span> : null}
          </Choice>
        );
      })}
    </div>
  );
}
