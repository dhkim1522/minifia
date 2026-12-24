import { Component } from "react";
import type { ReactNode } from "react";
import { isRoomCode } from "../../shared/roomCode";
import { reportFault } from "../net/api";
import { clearSession } from "../net/session";
import { ErrorScreen } from "../screens/ErrorScreen";

interface ScreenGuardProps {
  children: ReactNode;
  /** 시험에서 바꾼다. 기본은 페이지를 새로 연다 — 화면 조각을 못 받은 경우까지 한 번에 되살린다 */
  reload?: () => void;
  home?: () => void;
}

const goHome = () => {
  clearSession();
  window.location.assign("/");
};

// 화면 코드가 깨졌을 때 빈 화면 대신 "다시 들어가기"를 보인다(1-5). 입장 정보는 남아 있어 새로 열면 하던 판으로 돌아간다.
export class ScreenGuard extends Component<ScreenGuardProps, { broken: boolean }> {
  override state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  override componentDidCatch() {
    const code = /^\/r\/([^/]+)\/?$/.exec(window.location.pathname)?.[1];
    if (code !== undefined && isRoomCode(code)) reportFault(code);
  }

  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <ErrorScreen
        message="화면이 멈췄어요"
        action={{ label: "다시 들어가기", onClick: this.props.reload ?? (() => window.location.reload()) }}
        onHome={this.props.home ?? goHome}
      />
    );
  }
}
