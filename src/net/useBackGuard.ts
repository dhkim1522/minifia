import { useEffect, useRef } from "react";

/**
 * 방에 있는 동안 휴대폰 뒤로 가기를 붙잡는다(1-3). 같은 주소의 기록을 하나 더 쌓아 두고, 뒤로 가면 다시 쌓으며 onBack 을 부른다 —
 * 주소가 그대로라 App 은 같은 방 화면을 유지한다. 나가기 확인은 부르는 쪽이 띄운다.
 */
export function useBackGuard(active: boolean, onBack: () => void): void {
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (!active) return;
    const hold = () => window.history.pushState({ roomGuard: true }, "", window.location.href);
    if ((window.history.state as { roomGuard?: unknown } | null)?.roomGuard !== true) hold();
    const onPop = () => {
      hold();
      back.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [active]);
}
