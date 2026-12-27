import type { ReactNode } from "react";

export interface SwitchProps {
  [attribute: `data-${string}`]: string | undefined;
  checked: boolean;
  onChange(checked: boolean): void;
  disabled?: boolean | undefined;
  /** 왼쪽에 놓는 이름. 줄 전체가 눌린다 */
  children: ReactNode;
}

/** 켜고 끄는 설정 한 줄. 누르는 즉시 적용되는 값에만 쓴다 */
export function Switch({ checked, onChange, children, ...rest }: SwitchProps) {
  return (
    <button {...rest} type="button" role="switch" aria-checked={checked} className="mf-switch" onClick={() => onChange(!checked)}>
      <span>{children}</span>
      <span className="mf-switch__track" aria-hidden="true" />
    </button>
  );
}
