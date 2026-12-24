import { Backdrop } from "../components/Backdrop";
import { Button } from "../components/Button";

interface ErrorScreenProps {
  message: string;
  /** 되돌아갈 길이 있을 때의 주 단추(화면 오류의 "다시 들어가기"). 있으면 [처음으로]는 보조 단추가 된다 */
  action?: { label: string; onClick: () => void };
  onHome: () => void;
}

// 방에 있을 수 없게 된 경우(내보내짐, 방 닫힘)와 화면 오류의 화면. 입장 배경 위 가운데에 사유 한 문장과 단추뿐이고 진홍은 쓰지 않는다.
export function ErrorScreen({ message, action, onHome }: ErrorScreenProps) {
  return (
    <Backdrop layout="entry" scene="lobby">
      <main className="mf-root mf-entry mf-error">
        <div className="mf-error__body">
          <h1 className="mf-t-heading mf-error__message">{message}</h1>
          {action ? (
            <Button variant="primary" block onClick={action.onClick}>
              {action.label}
            </Button>
          ) : null}
          <Button variant={action ? "secondary" : "primary"} block onClick={onHome}>
            처음으로
          </Button>
        </div>
      </main>
    </Backdrop>
  );
}
