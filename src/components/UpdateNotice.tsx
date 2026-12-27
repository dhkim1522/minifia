import { useAppUpdate } from "../net/appUpdate";
import { Button } from "./Button";
import "../styles/update-notice.css";

/** 새 버전 안내(결정 0134): 쉬는 화면에서만 뜨는 띠 하나. [새로 고침]을 누르면 새로 고치고 같은 자리로 돌아온다 */
export function UpdateNotice({ idle, reload = () => window.location.reload() }: { idle: boolean; reload?: () => void }) {
  if (!useAppUpdate(idle)) return null;
  return (
    <div className="mf-banner mf-banner--done mf-update" role="status">
      <span>새 버전이 나왔어요</span>
      <Button variant="secondary" data-app-update="" onClick={reload}>새로 고침</Button>
    </div>
  );
}
