import type { ComponentPropsWithRef } from "react";

// 고르기 부품(결정 0141): 칩·탭·얼굴 칸·카드. 고른 칸은 어디서나 금색 2px 테두리와 밝은 면이다.
// 이미 고른 칸을 다시 눌렀을 때 무엇을 할지는 부르는 쪽이 정한다.
export interface ChoiceProps extends Omit<ComponentPropsWithRef<"button">, "type" | "aria-pressed" | "aria-selected"> {
  [attribute: `data-${string}`]: string | undefined;
  /** chip 짧은 값 · tab 화면 전환(.mf-tabs 안) · face 얼굴과 이름 · card 아이콘이나 그림과 이름 */
  kind: "chip" | "tab" | "face" | "card";
  selected: boolean;
  /** 지금은 안 되지만 누르면 이유를 알려 준다 */
  inactive?: boolean | undefined;
  tone?: "danger" | "safe" | undefined;
  /** 지금 고를 수 있는 칸을 알리는 깜빡이는 금빛 */
  call?: boolean | undefined;
}

export function Choice({ kind, selected, inactive, tone, call, className, ...rest }: ChoiceProps) {
  const state = rest.role === "tab" ? { "aria-selected": selected } : { "aria-pressed": selected };
  return (
    <button
      {...rest}
      {...state}
      type="button"
      className={["mf-choice", `mf-choice--${kind}`, tone && `is-${tone}`, call && "is-call", className].filter(Boolean).join(" ")}
      {...(inactive ? { "aria-disabled": true } : {})}
      {...(call ? { "data-call": "" } : {})}
    />
  );
}
