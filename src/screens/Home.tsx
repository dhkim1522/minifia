import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { validateNickname } from "../../shared/nickname";
import { isRoomCode } from "../../shared/roomCode";

import { unlockAudio } from "../audio/unlock";
import { Backdrop } from "../components/Backdrop";
import { Button } from "../components/Button";
import { HumanCheckSheet } from "../components/HumanCheckSheet";
import { Icon } from "../components/Icon";
import { InAppNotice } from "../components/InAppNotice";
import { NicknameSheet } from "../components/NicknameSheet";
import { TextField } from "../components/TextField";
import { Toast, useToast } from "../components/Toast";
import { V2Icon } from "../components/v2/V2Icon";
import { createRoom, joinRoom, testModeFromPath } from "../net/api";
import { ENTRY_WIDE_QUERY, preloadEntryAssets } from "../net/assets";
import { messageForApiError, nicknameErrorText } from "../net/copy";
import { loadLastNickname, loadSession, saveLastNickname } from "../net/session";
import { useEntryKeyboard } from "../net/useEntryKeyboard";
import { resetFirstGameGuide } from "../net/useFirstGameGuide";
import { useMediaQuery } from "../net/useMediaQuery";
import { preloadWorld } from "../world/runtime";

/** 이름을 아직 정한 적 없는 사람이 [혼자 연습]에서 쓰는 이름. 저장하지 않는다. */
const PRACTICE_NICKNAME = "초보탐정";

interface HomeProps {
  onEnterRoom: (code: string, token: string, practice?: boolean) => void;
}

// S-01 첫 화면. 버튼과 코드 칸만 두고, 닉네임은 [방 만들기]·[참가] 를 누른 뒤 시트에서 묻는다(결정 0014).
export function Home({ onEnterRoom }: HomeProps) {
  const [createNickname, setCreateNickname] = useState("");
  const [joinNickname, setJoinNickname] = useState(loadLastNickname);
  const [code, setCode] = useState("");
  // 닉네임 시트: 어느 버튼으로 열었는지. 닫혀 있으면 null.
  const [sheet, setSheet] = useState<"create" | "join" | null>(null);
  // 처음 열었을 때는 오류 문장이 없다. 한 번 입력한 뒤부터 칸 아래에 보여 준다.
  const [touched, setTouched] = useState(false);
  // 서버가 거절한 이유는 한 번에 하나만, 해당 칸 아래에 둔다. 그 칸을 고치면 지운다.
  const [serverNicknameError, setServerNicknameError] = useState<string | null>(null);
  const [serverCodeError, setServerCodeError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 서버가 사람 확인을 요구한 방 만들기(결정 0135). 통과하면 같은 버튼을 그 값과 함께 다시 누른 것으로 친다.
  const [check, setCheck] = useState<{ siteKey: string; practice: boolean } | null>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const { entryRef, formPanelRef } = useEntryKeyboard<HTMLDivElement>(codeInputRef, sheet === null);
  const { toast, show } = useToast();
  const wide = useMediaQuery(ENTRY_WIDE_QUERY);
  // 대기실 첫 그림(배경·인물)과 맵 청크(three)가 비어 보이지 않게 첫 화면에서 미리 받아 둔다.
  useEffect(() => {
    preloadEntryAssets(wide);
  }, [wide]);
  useEffect(() => preloadWorld(), []);

  const nickname = sheet === "create" ? createNickname : joinNickname;
  const validation = validateNickname(nickname);
  const localError = touched && !validation.ok ? nicknameErrorText(validation.reason) : null;
  const nicknameError = serverNicknameError ?? localError;
  const codeReady = isRoomCode(code) && !busy;

  function handleNicknameChange(value: string) {
    if (sheet === "create") setCreateNickname(value);
    else setJoinNickname(value);
    setTouched(true);
    setServerNicknameError(null);
  }

  function handleCodeChange(value: string) {
    setCode(value);
    setServerCodeError(null);
  }

  function openCreate() {
    setTouched(false);
    setServerNicknameError(null);
    setServerCodeError(null);
    setSheet("create");
  }

  function openJoin(e: FormEvent) {
    e.preventDefault();
    if (!codeReady) return;
    // 이 브라우저가 이미 그 방의 토큰을 갖고 있으면 닉네임을 묻지 않고 같은 자리로 돌아간다(D-07).
    const stored = loadSession();
    if (stored && stored.code === code) {
      unlockAudio(); // 이 탭도 사용자 제스처다 — 방 화면의 오디오를 여기서 깨운다(D-7)
      onEnterRoom(code, stored.token);
      return;
    }
    setTouched(false);
    setServerNicknameError(null);
    setServerCodeError(null);
    setSheet("join");
  }

  function closeNicknameSheet() {
    // 오류로 자동으로 닫힌 시트는 같은 이름으로 다시 시도할 수 있다. 직접 닫을 때만 새 만들기 입력을 비운다.
    if (sheet === "create") setCreateNickname("");
    setSheet(null);
  }

  async function handleCreate(human?: string) {
    unlockAudio(); // 제출 탭이 곧 소리를 켜는 제스처다: 어떤 await 보다 먼저, 같은 틱에서(D-7, B-3)
    if (busy || !validation.ok) return;
    setBusy(true);
    setServerNicknameError(null);
    setServerCodeError(null);
    const result = await createRoom(validation.nickname, { testMode: testModeFromPath(window.location.pathname), ...(human !== undefined ? { human } : {}) });
    setBusy(false);
    if (result.ok) {
      saveLastNickname(validation.nickname);
      // 입장 성공 직후: 로비 맵 3초 조작 측정(06-19)의 시작점
      performance.mark("room-enter");
      onEnterRoom(result.data.code, result.data.token);
      return;
    }
    if (result.siteKey !== undefined && human === undefined) {
      setCheck({ siteKey: result.siteKey, practice: false });
      return;
    }
    // 방 만들기에서 나올 수 있는 오류는 닉네임 칸 아래와 토스트뿐이다. 입력한 닉네임은 지우지 않는다.
    const message = messageForApiError(result.error, "create");
    if (message.place === "nickname") {
      setServerNicknameError(message.text);
    } else {
      setSheet(null);
      show(message.text);
    }
  }

  // 혼자 연습(결정 0133): 이름도 묻지 않고 바로 방을 열어, 대기실이 봇을 채우고 시작한다.
  async function handlePractice(human?: string) {
    unlockAudio();
    if (busy) return;
    setBusy(true);
    const last = validateNickname(loadLastNickname());
    const result = await createRoom(last.ok ? last.nickname : PRACTICE_NICKNAME, { testMode: testModeFromPath(window.location.pathname), ...(human !== undefined ? { human } : {}) });
    setBusy(false);
    if (!result.ok) {
      if (result.siteKey !== undefined && human === undefined) {
        setCheck({ siteKey: result.siteKey, practice: true });
        return;
      }
      show(messageForApiError(result.error, "create").text);
      return;
    }
    resetFirstGameGuide();
    performance.mark("room-enter");
    onEnterRoom(result.data.code, result.data.token, true);
  }

  async function handleJoin() {
    unlockAudio(); // 제출 탭이 곧 소리를 켜는 제스처다: 어떤 await 보다 먼저, 같은 틱에서(D-7, B-3)
    if (busy || !validation.ok || !isRoomCode(code)) return;
    setBusy(true);
    setServerNicknameError(null);
    setServerCodeError(null);
    const result = await joinRoom(code, validation.nickname);
    setBusy(false);
    if (result.ok) {
      saveLastNickname(validation.nickname);
      performance.mark("room-enter");
      onEnterRoom(code, result.data.token);
      return;
    }
    // 입력한 닉네임·코드는 지우지 않는다. 문구와 자리는 copy.ts 가 정한다.
    // 닉네임 오류는 열려 있는 시트 안에, 코드 오류와 그 밖의 오류는 시트를 닫고 첫 화면에 보여 준다.
    const message = messageForApiError(result.error, "home-code");
    if (message.place === "nickname") {
      setServerNicknameError(message.text);
      return;
    }
    setSheet(null);
    if (message.place === "code") setServerCodeError(message.text);
    else show(message.text);
  }

  return (
    <Backdrop layout="entry" scene="lobby">
      <main ref={entryRef} className="mf-root mf-entry mf-home">
        <header className="mf-entry__head">
          <h1 className="mf-t-display mf-home__title">미니피아</h1>
          <span className="mf-home__flourish" aria-hidden="true" />
          <p className="mf-entry__subtitle">우리 중 누가 마피아일까요?</p>
        </header>
        <div ref={formPanelRef} className="mf-entry__actions mf-entry__input-panel">
          <form className="mf-entry__form" onSubmit={openJoin}>
            <TextField
              label="방 코드"
              kind="code"
              value={code}
              onChange={handleCodeChange}
              placeholder={wide ? "방 코드 6자리" : "6자리 숫자"}
              inputRef={codeInputRef}
              error={serverCodeError}
              trailing={
                <Button variant="secondary" type="submit" disabled={!codeReady} className="mf-btn--field">
                  참가 <V2Icon name="chevronRight" size={16} />
                </Button>
              }
            />
          </form>
          <Button variant="primary" block icon={<Icon name="plus" size={20} />} onClick={openCreate} disabled={busy}>
            방 만들기
          </Button>
          <Button variant="text" block icon={<V2Icon name="bot" size={20} />} onClick={() => void handlePractice()} disabled={busy}>
            혼자 연습
          </Button>
          <InAppNotice />
        </div>
        <nav className="mf-home__legal" aria-label="안내">
          <a href="/terms">이용약관</a>
          <a href="/privacy">개인정보 안내</a>
        </nav>
      </main>
      {sheet ? (
        <NicknameSheet
          mode={sheet}
          roomCode={code}
          nickname={nickname}
          onNicknameChange={handleNicknameChange}
          error={nicknameError}
          submitDisabled={!validation.ok || busy}
          onSubmit={() => void (sheet === "create" ? handleCreate() : handleJoin())}
          onClose={closeNicknameSheet}
        />
      ) : null}
      {check ? (
        <HumanCheckSheet
          siteKey={check.siteKey}
          onPass={(token) => {
            setCheck(null);
            void (check.practice ? handlePractice(token) : handleCreate(token));
          }}
          onFail={() => {
            setCheck(null);
            show(messageForApiError("HUMAN_CHECK", "create").text);
          }}
          onClose={() => setCheck(null)}
        />
      ) : null}
      <Toast toast={toast} placement="bottom" />
    </Backdrop>
  );
}
