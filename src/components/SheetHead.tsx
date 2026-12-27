import type { ReactNode, Ref } from "react";
import { Button } from "./Button";
import { Icon } from "./Icon";

export interface SheetHeadProps {
  title: ReactNode;
  /** 있으면 오른쪽 끝에 닫기 × 를 둔다 */
  onClose?: (() => void) | undefined;
  closeRef?: Ref<HTMLButtonElement>;
  /** 제목과 닫기 사이에 놓는 것(쪽 번호, 소리 버튼) */
  children?: ReactNode;
}

/** 창의 머리줄: 제목은 왼쪽, 닫기는 오른쪽 44. Sheet 는 title 을 받으면 이 부품을 스스로 그린다 */
export function SheetHead({ title, onClose, closeRef, children }: SheetHeadProps) {
  return (
    <div className="mf-sheet__head">
      <h2 className="mf-sheet__title">{title}</h2>
      {children}
      {onClose ? <Button ref={closeRef} variant="icon" className="mf-sheet__close" aria-label="닫기" icon={<Icon name="close" size={20} />} onClick={onClose} /> : null}
    </div>
  );
}
