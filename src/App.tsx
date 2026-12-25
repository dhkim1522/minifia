import { useCallback, useEffect, useState } from "react";
import { isRoomCode } from "../shared/roomCode";
import { Backdrop } from "./components/Backdrop";
import { UpdateNotice } from "./components/UpdateNotice";
import { getPreview, testModeFromPath } from "./net/api";
import { exitReasonText } from "./net/copy";
import { markKicked } from "./net/kicked";
import { clearSession, loadSession, saveSession } from "./net/session";
import { ErrorScreen } from "./screens/ErrorScreen";
import { Home } from "./screens/Home";
import { JoinByLink } from "./screens/JoinByLink";
import { RoomScreen } from "./screens/RoomScreen";
import type { ExitReason } from "./screens/RoomScreen";

type Screen =
  | { screen: "home" }
  | { screen: "resuming"; code: string; token: string }
  | { screen: "join"; code: string; notice: string | null }
  | { screen: "room"; code: string; token: string; practice?: boolean }
  | { screen: "error"; message: string };

// 방 주소는 `/r/{코드}` 형식이며 토큰은 넣지 않는다.
function codeFromPath(pathname: string): string | null {
  const match = /^\/r\/([^/]+)\/?$/.exec(pathname);
  return match && isRoomCode(match[1]!) ? match[1]! : null;
}

// resume: 페이지를 새로 열 때만 "/" 에서 저장된 입장 정보를 이어받는다. 뒤로 가기로 "/" 에 온 경우는 첫 화면이다.
function screenFromLocation(resume: boolean): Screen {
  const { pathname } = window.location;
  const code = codeFromPath(pathname);
  const stored = loadSession();
  if (code === null) {
    // 테스트방 주소에서는 이전 방의 입장 정보를 보관한 채 첫 화면을 연다.
    if (testModeFromPath(pathname)) return { screen: "home" };
    return resume && stored ? { screen: "resuming", code: stored.code, token: stored.token } : { screen: "home" };
  }
  // 한 칸뿐인 입장 정보라 다른 방 링크는 이어받지 않고 그 방의 링크 참가 화면을 보인다.
  if (stored && stored.code === code) return { screen: "room", code, token: stored.token };
  return { screen: "join", code, notice: null };
}

export function App() {
  const [current, setCurrent] = useState<Screen>(() => screenFromLocation(true));

  const goHome = useCallback(() => {
    if (window.location.pathname !== "/") window.history.pushState(null, "", "/");
    setCurrent({ screen: "home" });
  }, []);

  const enterRoom = useCallback((code: string, token: string, practice = false) => {
    saveSession({ code, token });
    window.history.replaceState(null, "", `/r/${code}`);
    setCurrent({ screen: "room", code, token, practice });
  }, []);

  // 방에서 나온 이유별로 화면과 입장 정보를 정한다. 새 이유가 늘어도(01-11 의 gaveUp 등) default 가 첫 화면으로 보낸다.
  const handleExit = useCallback(
    (reason: ExitReason) => {
      switch (reason) {
        case "left":
          clearSession();
          goHome();
          return;
        case "kicked":
        case "votedOut":
        case "room_closed": {
          const session = loadSession();
          if (reason !== "room_closed" && session !== null) markKicked(session.code);
          clearSession();
          window.history.replaceState(null, "", "/");
          setCurrent({ screen: "error", message: exitReasonText(reason) });
          return;
        }
        case "invalid_token":
          clearSession();
          setCurrent((prev) =>
            prev.screen === "room"
              ? { screen: "join", code: prev.code, notice: exitReasonText("invalid_token") }
              : prev,
          );
          return;
        default:
          // replaced 등: 입장 정보는 그대로 두고 첫 화면으로. 이어받기는 페이지를 새로 열 때만 한다.
          goHome();
      }
    },
    [goHome],
  );

  // 뒤로·앞으로 가기: 주소에 맞는 화면을 다시 정한다.
  useEffect(() => {
    const onPopState = () => setCurrent(screenFromLocation(false));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // 낡은 입장 정보 확인(Pitfall 22): 방이 아직 있는지 먼저 물어, 없으면 정보를 지우고 첫 화면을 보여 준다.
  // 네트워크 실패 등은 방 화면이 연결 계층에서 판단하게 넘긴다.
  useEffect(() => {
    if (current.screen !== "resuming") return;
    const { code, token } = current;
    let cancelled = false;
    void getPreview(code).then((result) => {
      if (cancelled) return;
      if (!result.ok && result.error === "ROOM_NOT_FOUND") {
        clearSession();
        setCurrent({ screen: "home" });
        return;
      }
      window.history.replaceState(null, "", `/r/${code}`);
      setCurrent({ screen: "room", code, token });
    });
    return () => {
      cancelled = true;
    };
  }, [current]);

  if (current.screen === "room") {
    return <RoomScreen code={current.code} token={current.token} onExit={handleExit} practice={current.practice === true} />;
  }
  if (current.screen === "error") {
    return <ErrorScreen message={current.message} onHome={goHome} />;
  }
  if (current.screen === "resuming") {
    return (
      <Backdrop layout="entry" scene="lobby">
        <main className="mf-root mf-entry">
          <p className="mf-t-body mf-t-muted mf-entry__loading">방 정보를 불러오는 중…</p>
        </main>
      </Backdrop>
    );
  }
  if (current.screen === "join") {
    return <JoinByLink code={current.code} notice={current.notice} onEnterRoom={enterRoom} onHome={goHome} />;
  }
  return (
    <>
      <UpdateNotice idle />
      <Home onEnterRoom={enterRoom} />
    </>
  );
}
