import "../../styles/v2.css";
import { READY_TEXT } from "../../game/resultText";
import { Button } from "../Button";
import { V2Icon } from "./V2Icon";

// 한 판 더 버튼(결정 0132): 결과 카드 아래의 큰 버튼 하나. 순수 표시다 — 상태·잠금·시작 확인은 useReady 가 쥔다.
// 토글 = '한 판 더'와 누른 인원. 켜지면 체크와 '기다리는 중'·aria-pressed true.
// 이미 누른 방장(starts) = '지금 시작'과 누른 인원. 인원이 부족하면 흐림(dim) — aria-disabled 이지만 탭은 토스트를 부르러 onPress 로 간다.
// 승리 조명 전(inactive)은 흐림이고 눌러도 아무 일 없다. 사용자 문자열은 받지 않는다(숫자뿐).
// 버튼은 mousedown 의 기본 동작을 막아 입력칸의 포커스(키보드)를 뺏지 않는다.

export interface ReadyPillProps {
  /** 누르면 시작한다(이미 누른 방장) */
  starts: boolean;
  /** 토글: 내가 눌렀다 */
  on?: boolean;
  /** 누른 연결된 사람 수 */
  n?: number;
  /** 연결된 사람 수 */
  m?: number;
  /** starts: n 이 최소 인원 미만이라 흐림. 탭은 여전히 onPress 를 부른다(토스트) */
  dim?: boolean;
  /** 승리 조명 전이라 비활성. 눌러도 아무 일 없다 */
  inactive?: boolean;
  onPress(): void;
}

export function ReadyPill({ starts, on, n = 0, m = 0, dim, inactive, onPress }: ReadyPillProps) {
  const off = inactive === true;
  // 인원이 모자란 [지금 시작]: 누르면 토스트로 이유를 알려 준다. 승리 조명 전(off)은 눌러도 아무 일 없다
  const short = starts && dim === true;
  const label = starts ? READY_TEXT.start : on ? READY_TEXT.readyOn : READY_TEXT.ready;
  return (
    <Button
      variant="primary"
      block
      className="mv-ready"
      inactive={off || short}
      icon={!starts && on ? <V2Icon name="check" size={20} /> : undefined}
      aria-label={starts ? READY_TEXT.startLabel(n) : on ? READY_TEXT.readyOnLabel : undefined}
      aria-pressed={starts ? undefined : on === true}
      data-ready-pill=""
      data-ready-count={`${n}/${m}`}
      data-ready={starts ? undefined : String(on === true)}
      data-dim={short ? "true" : undefined}
      // 방장 흐림(n < 최소)도 aria-disabled 라 승리 조명 전 비활성은 따로 표시한다(E2E 가 둘을 가른다)
      data-inactive={off ? "true" : undefined}
      onMouseDown={(e) => e.preventDefault()}
      onClick={off ? undefined : onPress}
    >
      <span>{label}</span>
      <span className="mv-ready__count">{`${n} / ${m}`}</span>
    </Button>
  );
}
