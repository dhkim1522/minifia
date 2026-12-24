import { useState } from "react";
import type { ClientMessage, PublicPlayer, ReportReason, RoomView } from "../../shared/protocol";
import { playerColor } from "../game/playerIdentity";
import { faceSrc } from "../net/assets";
import { Button } from "./Button";
import { Sheet } from "./Sheet";
import { FaceList } from "./v2/FaceList";
import { V2Icon } from "./v2/V2Icon";
import "../styles/room-menu.css";

// 신고·차단(결정 0135): 얼굴을 누르고 할 일을 누른다. 채팅 가리기는 이 기기만, 신고는 서버 기록, 내보내기는 대기실에서 방장이 바로·게임 중에는 과반 투표.
// 상대에게는 아무것도 알리지 않는다. 여기서 보이는 것은 공개 정보와 내보내기 표의 수뿐이다.

const REASONS: ReadonlyArray<readonly [ReportReason, string]> = [
  ["abuse", "욕설·괴롭힘"],
  ["sexual", "음란한 말"],
  ["name", "불쾌한 이름"],
  ["disrupt", "게임 방해"],
];
/** 서버의 EXPEL_MIN 과 같은 뜻: 대상 말고 둘은 있어야 투표가 된다 */
const MIN_VOTERS = 2;

/** 고를 수 있는 사람: 나와 봇이 아닌 참가자 */
export const otherPeople = (view: RoomView): PublicPlayer[] => view.players.filter((p) => p.seat !== view.me.seat && p.bot !== true);

export interface PeopleSheetProps {
  view: RoomView;
  canSend: boolean;
  send(msg: ClientMessage): boolean;
  muted: ReadonlySet<number>;
  onMute(nickname: string): void;
  onClose(): void;
}

export function PeopleSheet({ view, canSend, send, muted, onMute, onClose }: PeopleSheetProps) {
  const people = otherPeople(view);
  const [seat, setSeat] = useState<number | undefined>(people.length === 1 ? people[0]!.seat : undefined);
  const [step, setStep] = useState<"actions" | "report" | "kick">("actions");
  const picked = people.find((p) => p.seat === seat);
  const votes = new Map((view.me.expel ?? []).map((v) => [v.seat, v.n]));
  const back = (): void => setStep("actions");

  return (
    <Sheet label="신고·차단" centered showClose className="mf-room-menu" onClose={onClose}>
      <div className="mf-room-menu__header">
        <h2 className="mf-t-heading mf-room-menu__title">신고·차단</h2>
      </div>
      <div data-people-sheet="">
        <FaceList
          faces={people.map((p) => ({ seat: p.seat, name: p.nickname, img: faceSrc(p.seat, p.animal), color: playerColor(p.seat, p.animal) }))}
          {...(picked !== undefined ? { value: picked.seat } : {})}
          onPick={(next) => {
            setSeat(next);
            back();
          }}
          label="참가자"
          {...(votes.size > 0 ? { tally: votes } : {})}
        />
      </div>
      {picked === undefined ? null : step === "report" ? (
        <div className="mf-room-menu__actions" role="group" aria-label="신고 이유" data-people-reasons="">
          {REASONS.map(([reason, label]) => (
            <Button key={reason} variant="secondary" block disabled={!canSend} data-report-reason={reason} onClick={() => {
              if (send({ t: "report", seat: picked.seat, reason })) onClose();
            }}>
              {label}
            </Button>
          ))}
          <Button variant="text" block onClick={back}>취소</Button>
        </div>
      ) : step === "kick" ? (
        <div className="mf-room-menu__actions" role="group" aria-label={`${picked.nickname}님을 내보낼까요?`}>
          <Button variant="primary" block onClick={back}>취소</Button>
          <Button variant="secondary" block disabled={!canSend} data-people-kick-confirm="" onClick={() => {
            if (send({ t: "kick", seat: picked.seat })) onClose();
          }}>
            내보내기
          </Button>
        </div>
      ) : (
        <div className="mf-room-menu__actions" data-people-actions="">
          <Button variant="secondary" className="mf-room-menu__row" icon={<V2Icon name="chat" size={22} />} aria-pressed={muted.has(picked.seat)} data-people-mute="" onClick={() => onMute(picked.nickname)}>
            <span>{muted.has(picked.seat) ? "채팅 다시 보기" : "채팅 가리기"}</span>
          </Button>
          <Button variant="secondary" className="mf-room-menu__row" icon={<V2Icon name="bell" size={22} />} disabled={!canSend} data-people-report="" onClick={() => setStep("report")}>
            <span>신고</span><V2Icon name="chevronRight" size={18} />
          </Button>
          <RemoveRow view={view} picked={picked} canSend={canSend} send={send} onKick={() => setStep("kick")} />
        </div>
      )}
    </Sheet>
  );
}

/** 대기실의 방장은 바로 내보내고, 게임 중에는 누구나 투표한다. 다시 누르면 거둔다. */
function RemoveRow({ view, picked, canSend, send, onKick }: { view: RoomView; picked: PublicPlayer; canSend: boolean; send(msg: ClientMessage): boolean; onKick(): void }) {
  const icon = <V2Icon name="deny" size={22} />;
  if (view.phase === "lobby") {
    if (view.players.find((p) => p.seat === view.me.seat)?.isHost !== true) return null;
    return (
      <Button variant="secondary" className="mf-room-menu__row" icon={icon} disabled={!canSend} data-people-kick="" onClick={onKick}>
        <span>내보내기</span><V2Icon name="chevronRight" size={18} />
      </Button>
    );
  }
  if (view.phase === "ended" || picked.gone === true) return null;
  const voters = view.players.filter((p) => p.bot !== true && p.gone !== true && p.sat !== true && p.connected && p.seat !== picked.seat).length;
  if (voters < MIN_VOTERS) return null;
  const vote = view.me.expel?.find((v) => v.seat === picked.seat);
  const mine = vote?.mine === true;
  return (
    <Button variant="secondary" className="mf-room-menu__row" icon={icon} disabled={!canSend} aria-pressed={mine} data-people-expel="" onClick={() => send({ t: "expel", seat: picked.seat, on: !mine })}>
      <span>{vote ? `내보내기 투표 ${vote.n}/${vote.need}` : "내보내기 투표"}</span>
      {mine ? <V2Icon name="check" size={18} /> : null}
    </Button>
  );
}
