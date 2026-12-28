import type { ComponentPropsWithRef, MouseEvent, ReactNode } from "react";
import { emitSignal } from "../audio/signals";

// 앱의 버튼은 이 부품 하나다(결정 0141). 고르는 법과 상태는 docs/ui-guide.md, 모양은 ds.css 의 "버튼"과 "누르는 부품의 상태".
//   primary   상아색. 한 화면에 하나, 지금 가장 권하는 행동
//   secondary 남색 면. 나머지 행동
//   text      면이 없다. 취소·건너뛰기 같은 물러서는 행동
//   icon      44 정사각. 글이 없으므로 aria-label 이 꼭 있어야 한다

interface CommonProps extends Omit<ComponentPropsWithRef<"button">, "onClick" | "aria-label"> {
  [attribute: `data-${string}`]: string | undefined;
  /** 부모 폭을 채운다 */
  block?: boolean | undefined;
  /** 글자 앞 아이콘. 글자와 한 묶음으로 가운데에 놓인다 */
  icon?: ReactNode;
  /** 지금은 안 되지만 누르면 이유를 알려 준다. disabled 와 달리 onClick 이 불린다 */
  inactive?: boolean | undefined;
  /** 뜻이 있는 색: danger 처형·되돌릴 수 없는 동작, safe 살리기 */
  tone?: "danger" | "safe" | undefined;
  /** 지금 눌러야 할 버튼 하나에만 켜는 깜빡이는 금빛 */
  call?: boolean | undefined;
  onClick?: ((event: MouseEvent<HTMLButtonElement>) => void) | undefined;
}

export type ButtonProps = CommonProps &
  ({ variant?: "primary" | "secondary" | "text"; "aria-label"?: string | undefined } | { variant: "icon"; "aria-label": string });

// type 기본값은 "button" 이라 폼 안에서 실수로 제출되지 않는다. 제출 버튼만 type="submit" 을 넘긴다.
export function Button({ variant = "primary", block, icon, inactive, tone, call, type = "button", onClick, className, children, ...rest }: ButtonProps) {
  const classes = ["mf-btn", `mf-btn--${variant}`, block && "mf-btn--block", tone && `is-${tone}`, call && "is-call", className]
    .filter(Boolean)
    .join(" ");
  // 주요(primary) 버튼의 클릭만 닫힌 신호 tap 을 보낸다(12-08). 어떤 소리를 낼지·밤에 무음일지는 소리 감독이 정한다. 비활성은 신호가 없다
  const handleClick =
    variant === "primary" && !inactive
      ? (event: MouseEvent<HTMLButtonElement>) => {
          emitSignal({ kind: "tap" });
          onClick?.(event);
        }
      : onClick;
  return (
    <button
      {...rest}
      type={type}
      className={classes}
      onClick={handleClick}
      {...(inactive ? { "aria-disabled": true } : {})}
      {...(call ? { "data-call": "" } : {})}
    >
      {icon}
      {children}
    </button>
  );
}
