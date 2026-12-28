import { useEffect, useRef } from "react";
import { isAlive } from "../../shared/game/alive";
import type { ClientMessage, RoomView } from "../../shared/protocol";
import { DAY_COPY } from "../game/dayView";
import { voteOpenOf, type DayBeat } from "../game/dayScene";
import { useViewChoice } from "../net/useViewChoice";
import "../styles/day-moment.css";
import "../styles/event-choices.css";
import { PhaseEvent } from "./PhaseEvent";
import { VerdictPicker, type Verdict } from "./v2/VerdictPicker";
import { V2Icon } from "./v2/V2Icon";

// 낮의 긴장 박자(결정 0130)를 장면 위에 얹는 부품: 동시 지목 셋·둘·하나 → 몇 명이 가리켰나 → 생사 투표 → 한 표씩 뒤집힘 → 정체 공개.
// 지금 박자는 scene(useDayScene) 하나에서만 온다. 공개 전의 값(누가 무엇을 골랐나·정체)은 scene 에 없으므로 여기서도 그리지 않는다.
// 생사 투표 화면은 역할과 무관하게 같다. 이미 던진 수만 점으로 보이고 누가 어느 쪽인지는 끝날 때까지 없다.

interface DayMomentProps {
  view: RoomView;
  scene: DayBeat | null;
  send: (msg: ClientMessage) => boolean | void;
  canSend: boolean;
  /** 서버가 행동을 거절한 횟수. 늘어나면 내 눌림을 서버 값으로 되돌린다 */
  rejected: number;
  /** 아직 고르지 않은 사람에게 버튼을 빛낸다 */
  call: boolean;
  onCallUsed: () => void;
}

/** 이미 고른 사람 수만큼 켜지는 점 */
function Dots({ count, total, label }: { count: number; total: number; label: string }) {
  return (
    <div className="mf-moment__dots" role="img" aria-label={`${label} ${count} / ${total}`} data-moment-dots={`${count}/${total}`}>
      {Array.from({ length: total }, (_, i) => <i key={i} className={i < count ? "is-on" : undefined} />)}
    </div>
  );
}

type Flash = "point" | "mafia" | "clear" | "spared" | "blow";

/** 이 박자가 시작될 때 화면이 한 번 번쩍이는 색 */
function flashOf(scene: DayBeat | null): Flash | undefined {
  if (scene?.stage === "pointed" && scene.votes > 0) return "point";
  if (scene?.stage === "flip" && scene.result && !scene.passed) return "spared";
  if (scene?.stage === "fate" && scene.mafia !== undefined) return scene.mafia ? "mafia" : "clear";
  if (scene?.stage === "dawn" && scene.victim) return "blow";
  return undefined;
}

/** 장면 가장자리가 어두워지는 정도: 0 없음 · 1 조금 · 2 마지막 정적 */
function closeInOf(scene: DayBeat | null): 0 | 1 | 2 {
  if (scene === null) return 0;
  if (scene.stage === "fate") return scene.hush ? 2 : 1;
  if (scene.stage === "flip") return scene.last ? 2 : 1;
  if (scene.stage === "steps") return scene.hush ? 2 : 1;
  if (scene.stage === "dawn") return scene.victim ? 1 : 0;
  return scene.stage === "pick" ? (scene.count === undefined ? 0 : 1) : 1;
}

/** 번쩍임과 어두운 가장자리. 카드가 가려진 동안(채팅 입력 등)에도 장면 위에 남는다. 늦게 들어온 화면은 지나간 번쩍임을 다시 틀지 않는다 */
export function DayGlow({ scene }: { scene: DayBeat | null }) {
  const flash = flashOf(scene);
  const passed = useRef(flash);
  const step = scene?.stage === "steps" && !scene.hush ? scene.step : 0;
  if (passed.current !== flash) passed.current = undefined;
  return (
    <div className="mf-moment-glow" aria-hidden="true" data-close-in={closeInOf(scene)}>
      {flash !== undefined && passed.current === undefined ? <i key={flash} data-moment-flash={flash} /> : null}
      {step > 0 ? <b key={step} data-moment-step={step} /> : null}
    </div>
  );
}

export function DayMoment({ view, scene, send, canSend, rejected, call, onCallUsed }: DayMomentProps) {
  const serverVerdict: Verdict | undefined = view.me.verdictVote === undefined ? undefined : view.me.verdictVote ? "yes" : "no";
  const [verdict, chooseVerdict] = useViewChoice<Verdict | undefined>(view, serverVerdict);
  const seenRejects = useRef(rejected);
  useEffect(() => {
    if (seenRejects.current === rejected) return;
    seenRejects.current = rejected;
    chooseVerdict(serverVerdict);
    // chooseVerdict 는 렌더마다 새 함수지만 setState 만 부른다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rejected]);

  if (scene === null || scene.stage === "defense" || scene.stage === "steps" || scene.stage === "dawn") return null;
  const nameOf = (seat: number): string => view.players.find((p) => p.seat === seat)?.nickname ?? "";

  if (scene.stage === "pick") {
    const picked = view.day?.picked;
    return (
      <PhaseEvent kind="point-pick" className="mf-moment mf-moment--count" interactive={false}>
        {scene.count !== undefined ? <strong key={scene.count} className="mf-moment__count" data-moment-count={scene.count}>{scene.count}</strong> : null}
        {picked !== undefined ? <Dots count={picked.count} total={picked.total} label="고른 사람" /> : null}
      </PhaseEvent>
    );
  }

  if (scene.stage === "pointed") {
    if (!scene.named) return null;
    return (
      <PhaseEvent
        kind="point-result"
        className="mf-moment"
        interactive={false}
        title={scene.seat !== undefined ? nameOf(scene.seat) : scene.votes === 0 ? DAY_COPY.pointedNobody : DAY_COPY.pointedSplit}
      >
        {scene.seat !== undefined ? <p className="mf-moment__sub" data-point-votes={scene.votes}>{DAY_COPY.pointedBy(scene.votes)}</p> : null}
      </PhaseEvent>
    );
  }

  if (scene.stage === "cast") {
    const voting = voteOpenOf(view);
    const voters = view.players.filter((p) => isAlive(p) && p.seat !== scene.seat).length;
    const press = (v: Verdict): void => {
      if (!canSend || send({ t: "verdict", agree: v === "yes" }) === false) return;
      chooseVerdict(v);
      onCallUsed();
    };
    return (
      <PhaseEvent kind="verdict" className="mf-moment" gold title={DAY_COPY.verdictAsk(nameOf(scene.seat))} interactive={voting}>
        <div className="mf-game__verdict" data-verdict-row="">
          {voting ? <VerdictPicker {...(verdict !== undefined ? { value: verdict } : {})} onChange={press} {...(canSend ? {} : { disabled: true })} {...(call ? { call: true } : {})} /> : null}
          <Dots count={view.day?.voted?.length ?? 0} total={voters} label="투표한 사람" />
        </div>
      </PhaseEvent>
    );
  }

  if (scene.stage === "flip") {
    const title = scene.result ? (scene.passed ? DAY_COPY.condemned : DAY_COPY.spared) : scene.last ? DAY_COPY.lastVote : nameOf(scene.seat);
    return (
      <PhaseEvent kind="verdict-result" className={scene.last ? "mf-moment is-last" : "mf-moment"} title={title} interactive={false}>
        <div className="mf-moment__cards" aria-hidden="true">
          {scene.shown.map((yes, i) => (
            <span key={i} className={yes ? "mf-moment__card is-yes" : "mf-moment__card is-no"} data-flip={yes ? "yes" : "no"}>
              <V2Icon name={yes ? "thumbDown" : "thumbUp"} size={18} />
            </span>
          ))}
          {Array.from({ length: scene.left }, (_, i) => <span key={`left-${i}`} className="mf-moment__card" data-flip="covered" />)}
        </div>
        {scene.result && !scene.passed ? <p className="mf-moment__sub">{DAY_COPY.sparedSub}</p> : null}
      </PhaseEvent>
    );
  }

  if (!scene.revealed || scene.mafia === undefined || scene.dark) return null;
  return (
    <PhaseEvent kind="execution" className={scene.mafia ? "mf-moment mf-moment--red" : "mf-moment mf-moment--cold"} title={scene.mafia ? DAY_COPY.fateMafia : DAY_COPY.fateClear} interactive={false}>
      <p className="mf-moment__sub">{nameOf(scene.seat)}</p>
    </PhaseEvent>
  );
}
