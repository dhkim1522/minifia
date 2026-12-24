import { useState } from "react";
import type { RoomView, SummaryRow } from "../../shared/protocol";
import type { Highlight } from "../game/highlights";
import { READY_TEXT } from "../game/resultText";
import { saveCasePicture } from "../game/casePicture";
import { Button } from "./Button";
import { PlayerName } from "./PlayerName";
import { PlayerPortrait } from "./PlayerPortrait";
import { Sheet } from "./Sheet";
import "../styles/sheet.css";

export interface CaseLogSheetProps {
  view: RoomView & { result: NonNullable<RoomView["result"]> };
  highlights: readonly Highlight[];
  onNotice(text: string): void;
  onClose(): void;
}

type Line = { key: string; from: number; verb: string; to?: number };

/** 한 라운드의 기록을 '지목 · 투표 · 밤' 세 묶음의 줄로 편다. 빈 묶음은 만들지 않는다 */
function blocksOf({ points, exec, night }: SummaryRow): { title: string; lines: Line[] }[] {
  const nights: Line[] = [
    ...(night?.target === undefined ? [] : [{ key: "kill", from: night.target, verb: night.died ? "습격당함" : "살아남음" }]),
    ...(night?.guards ?? []).map((g) => ({ key: `g${g.seat}`, from: g.seat, verb: "치료", to: g.target })),
    ...(night?.checks ?? []).map((c) => ({ key: `c${c.seat}`, from: c.seat, verb: c.isMafia ? "수사, 마피아" : "수사, 마피아 아님", to: c.target })),
  ];
  return [
    { title: "지목", lines: (points ?? []).map((p) => ({ key: `p${p.seat}`, from: p.seat, verb: "→", to: p.target })) },
    { title: exec === undefined ? "생사 투표" : `생사 투표 · 처형 ${exec.yes} 살린다 ${exec.no}`, lines: (exec?.votes ?? []).map((v) => ({ key: `v${v.seat}`, from: v.seat, verb: v.agree ? "처형" : "살린다" })) },
    { title: "밤", lines: nights },
  ].filter((block) => block.lines.length > 0);
}

/** 사건 기록(결정 0132): 라운드별로 접어 둔 표와 그림 한 장 저장. 결과 단계에서만 연다 */
export function CaseLogSheet({ view, highlights, onNotice, onClose }: CaseLogSheetProps) {
  const [busy, setBusy] = useState(false);
  const who = (seat: number) => {
    const player = view.players.find((p) => p.seat === seat);
    return (
      <span className="mf-case__who">
        <PlayerPortrait className="mf-case__face" seat={seat} animal={player?.animal} />
        <PlayerName seat={seat}>{player?.nickname ?? `${seat + 1}번 자리`}</PlayerName>
      </span>
    );
  };
  const save = async () => {
    setBusy(true);
    const outcome = await saveCasePicture(view, highlights);
    setBusy(false);
    if (outcome === "failed") onNotice("그림을 만들지 못했어요");
    if (outcome === "saved") onNotice("그림을 저장했어요");
  };
  return (
    <Sheet label={READY_TEXT.log} onClose={onClose}>
      {(requestClose, closing) => (
        <div className="mf-case" data-case-log="">
          <h2 className="mf-t-heading mf-sheet__title">{READY_TEXT.log}</h2>
          <div className="mf-case__days">
            {view.result.summary.map((row) => {
              const blocks = blocksOf(row);
              return blocks.length === 0 ? null : (
                <details key={row.n} className="mf-case__day" data-case-day={row.n}>
                  <summary>{`${row.n}일째`}</summary>
                  {blocks.map((block) => (
                    <section key={block.title}>
                      <h3>{block.title}</h3>
                      <ul>
                        {block.lines.map((line) => (
                          <li key={line.key}>{who(line.from)}<span className="mf-case__verb">{line.verb}</span>{line.to === undefined ? null : who(line.to)}</li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </details>
              );
            })}
          </div>
          <div className="mf-sheet__actions">
            <Button variant="primary" block disabled={closing || busy} onClick={() => void save()}>그림으로 저장</Button>
            <Button variant="secondary" block disabled={closing} onClick={requestClose}>닫기</Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
