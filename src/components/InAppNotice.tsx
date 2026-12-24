import { externalBrowserUrl } from "../net/inApp";
import { V2Icon } from "./v2/V2Icon";

/** 메신저 안에서 열었을 때만 보이는 한 줄. 자리는 브라우저마다 따로라 방에 들어가기 전 화면에만 둔다. */
export function InAppNotice() {
  const url = externalBrowserUrl(navigator.userAgent, window.location.href);
  if (url === null) return null;
  return (
    <a className="mf-inapp" href={url} data-inapp-open="">
      소리·키보드가 이상하면 브라우저로 열기 <V2Icon name="chevronRight" size={14} />
    </a>
  );
}
