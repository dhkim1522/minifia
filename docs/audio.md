# 소리 (audio)

> 미니피아의 모든 소리는 브라우저 안에서 Web Audio 로 합성한다. 외부 소리 파일도 소리 라이브러리도 없다. 결정은 `docs/decisions/0070-v2-sound-polish.md`, 구조는 `docs/architecture.md` 의 `src/audio/` 절.

## 출처 기록

- 외부 소리 자산: **0** (git 이 추적하는 `public/`·`src/` 에 mp3·ogg·wav·m4a·aac·flac·opus 파일이 없다).
- 소리 라이브러리: **0** (`package.json` 에 howler·tone·zzfx 등이 없다. 소리는 브라우저 기본 Web Audio 만 쓴다).
- 레시피(발진기·필터링한 잡음·엔벨로프)는 이 저장소에서 직접 작성했다. 알려진 곡의 선율을 인용하지 않았다. 코드 진행은 일반적인 재즈 화성(Dm9·Gm9·A7♭9)이고 음높이·리듬 배치는 직접 정했다.
- 작성일: 2026-11-06 (12페이즈).
- 정적 시험: `test/unit/soundProvenance.test.ts` (오디오 파일·소리 라이브러리가 생기면 아래 표에 행이 있어야 통과), `test/unit/soundProtocol.test.ts` (이 문서의 레시피 지도가 소리 id 58개를 모두 담는지, 서버가 소리를 모르는지), `test/unit/soundStaticGuard.test.ts` (`src/audio/` 가 허용된 입력만 읽는지).

## 샘플을 들일 때 필수 항목

합성 소리가 마음에 들지 않아 특정 id 만 녹음 샘플로 바꾸게 되면(결정 0070 의 열린 것, 하이브리드) 다음 칸을 모두 채운 행이 있어야 한다. 지금은 행이 없다.

| id | 출처 URL | 라이선스 | 증빙(저장소 안 파일·스크린샷 경로) | 받은 날짜 | 수정 여부 | 상업 이용 가능 |
|----|----------|----------|--------------------------------------|-----------|-----------|----------------|
| (없음) | | | | | | |

## 레시피 지도

소리 id는 배경음 7개와 효과음 51개다. `src/audio/recipes.ts`의 `RECIPES`·`BEDS`가 각 소리를 정의한다. 공개 방 상태와 로컬 신호를 해석하는 규칙은 `src/audio/director.ts`, 시간표는 `src/audio/script.ts`에 있다.

대기실과 토론에서는 D단조 재즈 화성에 베이스, 브러시, 부드러운 건반을 쌓는다. 대기실은 박마다 여유를 두고 토론은 네 박을 걷는 베이스와 스윙 엇박으로 움직인다. 밤에는 같은 D단조의 건반을 낮게 드문드문 연주한다. 동시 지목은 마감 직전 현이 조여 오다 0.3초 비우고, 다 같이 가리키는 순간 한 번 크게 친다. 정체 공개는 심장 박동 뒤 완전한 정적을 두고, 마피아였으면 붉은 소리(`fate.red`), 아니었으면 차가운 소리(`fate.cold`)가 난다. 공개 전에는 결과를 알려 주는 소리가 없다. 의심표는 종이가 스치고 눌러 붙는 소리다. 의심표 음은 토론 중 현재 공개 의심표가 새로 붙거나 다른 상대에게 옮겨질 때 모두에게 한 번 재생된다.

| 소리 id | 일어나는 일 | 정의 → 규칙이 있는 파일 |
|---------|-------------|--------------------------|
| `bed.lobby` | 대기실(로비) | recipes.ts → director.ts (`BED_OF`) |
| `bed.reveal` | 역할 확인 무대 | recipes.ts → director.ts (`BED_OF`) |
| `bed.day` | 낮 알림·토론 | recipes.ts → director.ts (`BED_OF`) |
| `bed.vote` | 지목·결선·마지막 3인·변론·생사 투표·정체 공개(공개 직전에는 정적) | recipes.ts → director.ts (`BED_OF`) · script.ts |
| `bed.night` | 밤(모든 역할이 같은 소리) | recipes.ts → director.ts (`BED_OF`) |
| `bed.dawn` | 아침 | recipes.ts → director.ts (`BED_OF`) · script.ts |
| `bed.result` | 결과 | recipes.ts → director.ts (`BED_OF`) |
| `ui.tap` | 주요 버튼을 누름(밤에는 무음) | recipes.ts → director.ts |
| `ui.toggle` | 소리 단추를 누름(켬·끔 변형) | recipes.ts → engine.ts (`setOn`) |
| `ui.deny` | 서버가 요청을 거절해 토스트가 뜸 | recipes.ts → director.ts |
| `ui.card` | 카드·편지 도착(종류 구분 없음) | recipes.ts → script.ts · director.ts |
| `ui.host` | 자막 띠가 바뀜(단계 전환), 밤 진입도 모든 역할 같음 | recipes.ts → director.ts |
| `lobby.join` | 사람이 입장함 | recipes.ts → director.ts |
| `game.start` | 시작해 배정 3초가 열림 | recipes.ts → director.ts |
| `role.flip` | 역할 카드 공개·결과의 직업 뒤집기(직업별 차이 없음) | recipes.ts → script.ts · director.ts |
| `day.start` | 낮 알림 진입 | recipes.ts → director.ts |
| `timer.tick` | 공개 카운트다운 마지막 5초 초마다(낮 토론·변론·생사 투표만) | recipes.ts → director.ts · script.ts (`castScript`) |
| `suspect.mark` | 낮에 공개 의심표가 새로 붙거나 다른 상대에게 옮겨짐 | recipes.ts → director.ts |
| `phase.vote` | 지목 단계 진입 | recipes.ts → director.ts |
| `pin.on` | 핀 조명이 새 사람에게 켜짐(지목 공개의 단독 최다·결선·마지막 3인) | recipes.ts → script.ts (`pointedScript`) · director.ts |
| `pick.tick` | 동시 지목 마감 앞 셋·둘·하나(모두 같다) | recipes.ts → script.ts (`pickScript`) |
| `tension.strings` | 지목 마감 2.5초 전부터 조여 오는 현 | recipes.ts → script.ts (`pickScript`) |
| `pick.point` | 모두 동시에 가리킴(지목 공개 순간 한 번) | recipes.ts → script.ts (`pointedScript`) |
| `runoff.intro` | 결선 진입 | recipes.ts → director.ts |
| `runoff.reveal` | 결선 득표 수 공개 | recipes.ts → director.ts |
| `showdown.reveal` | 마지막 3인 지목 공개 | recipes.ts → director.ts |
| `vote.cast` | 살린다·처형한다를 고르거나 바꿈(두 선택이 같은 소리) | recipes.ts → director.ts |
| `verdict.heart` | 심장 박동: 지목된 사람이 드러난 뒤 3번, 정체 공개 앞 4번 | recipes.ts → script.ts (`pointedScript`·`verdictScript`) |
| `execution.gavel` | 생사 투표 가결(표를 다 뒤집은 뒤 의사봉) | recipes.ts → script.ts (`flipScript`) |
| `execution.rise` | 처형된 사람이 먼지로 사라짐 | recipes.ts → script.ts (`verdictScript`) |
| `verdict.flip` | 생사 투표 표를 한 장씩 뒤집음(장마다 음이 오른다) | recipes.ts → script.ts (`flipScript`) |
| `verdict.reject` | 생사 투표 부결(살았다) | recipes.ts → script.ts (`flipScript`) |
| `fate.red` | 정체 공개: 마피아였다 | recipes.ts → script.ts (`verdictScript`) |
| `fate.cold` | 정체 공개: 마피아가 아니었다 | recipes.ts → script.ts (`verdictScript`) |
| `night.fall` | 밤 진입(모두 같다) | recipes.ts → script.ts · director.ts |
| `night.cue` | 밤 로컬 큐(각자 난수, 서버 입력 0) | recipes.ts → script.ts · director.ts |
| `night.step` | 밤 마감 직전 발소리 네 번(모든 역할이 같다) | recipes.ts → script.ts (`nightEndScript`) |
| `morning.blow` | 희생자가 있는 아침 첫머리의 습격음(모두) | recipes.ts → script.ts (`morningScript`) |
| `kill.slash` | 암살당한 본인만, 아침 도착 기준 | recipes.ts → script.ts · director.ts |
| `morning.dawn` | 아침 진입(결과 무관) | recipes.ts → script.ts |
| `morning.calm` | 평화로운 밤 알림 | recipes.ts → script.ts |
| `chalk.draw` | 분필 윤곽·희생자 알림 | recipes.ts → script.ts |
| `morning.saved` | 의사가 살렸다는 알림 | recipes.ts → script.ts |
| `will.quill` | 유언 편지 쓰는 동안 | recipes.ts → script.ts |
| `will.seal` | 편지 인장 | recipes.ts → script.ts |
| `will.fold` | 편지 접힘 | recipes.ts → script.ts |
| `emote.clap` | 박수 동작을 받음 | recipes.ts → script.ts |
| `emote.praise` | 최고 동작을 받음 | recipes.ts → script.ts · director.ts (`emote.*`) |
| `emote.handshake` | 악수 동작을 받음 | recipes.ts → script.ts · director.ts (`emote.*`) |
| `emote.dance` | 춤 동작을 받음 | recipes.ts → script.ts · director.ts (`emote.*`) |
| `emote.surprise` | 깜짝 동작을 받음 | recipes.ts → script.ts · director.ts (`emote.*`) |
| `emote.cry` | 엉엉 동작을 받음 | recipes.ts → script.ts · director.ts (`emote.*`) |
| `emote.deny` | 손사래 동작을 받음 | recipes.ts → script.ts · director.ts (`emote.*`) |
| `emote.point` | 손가락 동작을 받음 | recipes.ts → script.ts · director.ts (`emote.*`) |
| `emote.throat` | 목긋기 동작을 받음 | recipes.ts → script.ts · director.ts (`emote.*`) |
| `result.win` | 내 팀이 이김(결과 조명) | recipes.ts → script.ts |
| `result.lose` | 내 팀이 짐(결과 조명) | recipes.ts → script.ts |
| `voice.syl` | 사회자 띠의 웅얼 목소리(글자마다 한 음절, 음높이는 대본 cents). 22페이즈에서 옛 튜토리얼 소리 `tut.*` 12개를 지웠고 이 하나만 남겼다 — 24페이즈 새 튜토리얼이 다시 쓴다 | recipes.ts → voice.ts |

- 소리 없음으로 정한 것: 채팅 수신·보내기, 귓속말 도착, 직업 주장 배지 도장, 준비 토글, 방장 이양, 로비 퇴장, 밤의 모든 UI 조작.
- 밤 소리(`night.fall`·`night.cue`·`night.step`·`bed.night`)는 모든 역할이 같은 대본을 듣는다. 암살음(`kill.slash`)은 당한 본인만 듣는다.

## 시험 페이지

- 열기: `npm run dev` (`--host` 포함) 후 폰에서 `http://<Mac IP>:5173/?sound-lab=1`. 개발 문맥 전용이고 배포본 번들에는 들어가지 않는다.
- 56개를 ▶ 로 하나씩 듣고, [전부 계산] 으로 오프라인 렌더 검사(피크·NaN·무음·길이)를 헤드리스에서도 돌릴 수 있다.
- 마음에 들지 않는 id 를 알려 주면 `src/audio/recipes.ts` 의 레시피 한 줄만 고친다. 레벨이 문제면 `gainDb`, 길이면 `dur`, 음높이면 `f0`·`f1`.

## iOS 메모

- 무음 스위치를 존중한다(`audioSession.type = "ambient"`, 우회하지 않음). 다른 앱 음악과 섞인다. 앱 안에 무음 스위치 안내 글은 없다 — 소리가 안 나면 먼저 옆면 무음 스위치를 확인한다.
- 잠금 해제는 참가·만들기 제출 탭의 핸들러 맨 앞에서 동기 호출한다(비동기 뒤는 제스처로 치지 않는다). 재접속은 알약 또는 아무 탭에서 되살린다.
- 숨김(visibilitychange)에서는 suspend, 복귀에서는 resume 하며 놓친 일회성 소리는 틀지 않는다.
- 무음 스위치·잠금 화면 복귀·`interrupted` 복구·`audioSession` 의 실제 동작은 실기기에서만 확정할 수 있다 (`.planning/phases/12-sound-polish/12-TEAM-TEST.md`).
