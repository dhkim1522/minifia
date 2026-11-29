import "../styles/game.css";
import type { Ref } from "react";
import type { AnnounceIcon } from "../game/dayView";
import { V2Icon } from "./v2/V2Icon";

export interface ResultAnnounceProps {
  /** 지금 띄울 알림 글자. 없으면(null) 아무것도 그리지 않는다 */
  text: string | null;
  /** 공개 탈락의 조준 아이콘과 편지에 동반하는 아이콘은 문장 옆에 표시한다. */
  icon?: AnnounceIcon;
  /** 편지와 함께 나타날 때는 헤더 바로 아래에 표시한다. */
  withLetter?: boolean;
  bodyRef?: Ref<HTMLDivElement>;
  /** 세부 내용 위에 표시하는 발표 제목. 생략하면 text가 단독 발표가 된다. */
  label?: string;
  /** 재접속 첫 화면: 등장 모션 없이 남은 시간만 보인다(is-still) */
  still?: boolean;
  /** 중앙 단계 카드 안에서 결과 내용을 그린다. */
  embedded?: boolean;
}

// 결과 알림(8페이즈, UI-SPEC "결과 알림"): 뒤 맵을 어둡게 하는 모든 단계 공용 틀이다.
// 이름과 문장은 공백에서 줄바꿈하고, 탈락 소식과 편지 동반 알림은 아이콘을 글자 옆에 둔다.
// 한 번에 하나다 — 새 알림은 이전 것을 바꾼다(부르는 쪽 useDayFx 가 하나의 알림만 넘기고, key 가 글자라 바뀔 때 등장 모션이 다시 돈다).
// 결과가 없으면 요소 자체를 만들지 않는다. 글자는 React 텍스트 노드로만 그린다(닉네임이 들어가므로 HTML 로 읽히지 않는다, T-08-33).
// 아이콘은 장식(aria-hidden)이라 읽는 글자는 그대로 하나다. 알림은 입력을 가로채지 않는다(맵 탭·이름표 버튼이 그대로 눌린다).
// 23-07: label 이 있으면 글자 위에 한 줄 라벨을 둔다(정답 공개 "정답"). 읽는 글은 role=status 안에서 "정답 {키워드}" 하나다 — 둘 사이 공백 텍스트가 읽기 이음새다.
export function ResultAnnounce({ text, icon, withLetter, bodyRef, label, still, embedded }: ResultAnnounceProps) {
  if (text === null) return null;
  const elimination = icon === "target";
  const iconSize = withLetter || elimination ? 22 : 56;
  const cls = ["mf-announce", embedded ? "is-embedded" : "", label !== undefined ? "has-label" : "", withLetter ? "is-top is-with-letter" : "", elimination ? "is-elimination" : "", still === true ? "is-still" : ""].filter(Boolean).join(" ");
  return (
    <div className={cls} data-announce="" role={embedded ? undefined : "status"}>
      <div key={label === undefined ? text : `${label}\n${text}`} className="mf-announce__body" ref={bodyRef}>
        {icon !== undefined && <V2Icon name={icon} size={iconSize} className={elimination ? "mf-announce__icon is-death" : "mf-announce__icon"} />}
        {label !== undefined && (
          <>
            <span className="mf-announce__label" data-announce-label="">
              {label}
            </span>{" "}
          </>
        )}
        <span className="mf-announce__text">{text}</span>
      </div>
    </div>
  );
}
