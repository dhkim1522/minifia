# 작업 인계

> 두 PC·다음 세션이 이어 가는 데 필요한 최소 정보만 적는다. **해결된 항목은 지운다**(기록은 결정 기록·SUMMARY·git 에 있다). 6KB 이하(`test/unit/handoff.test.ts`). 환경 설정은 `docs/setup.md`.

## 지금 상태

- **v4 개편판**(`v4` 브랜치): [작업계획서](docs/revamp-plan.md) 1~8단계의 코드가 끝났고 배포했다. https://minifia-v4.dhplay.workers.dev (`2026-12-28T08:23:13Z+f7736caa`, 스모크 한 판 통과).
  - 새 낮: 토론 → 동시 지목 → 최후 변론 → 생사 투표 → 처형(마피아 여부만 공개) → 밤([0130](docs/decisions/0130-v4-tension-day-flow.md))
  - 밤 의심·탈락자 예측([0131](docs/decisions/0131-v4-night-suspect-and-ghost-guess.md)), 사건의 전말과 한 판 더([0132](docs/decisions/0132-v4-case-closed-and-one-more.md)), 혼자 연습과 초대([0133](docs/decisions/0133-v4-entry-practice-and-invite.md)), 저사양·넓은 화면([0134](docs/decisions/0134-v4-devices-and-wide-screens.md)), 신고·내보내기·횟수 제한([0135](docs/decisions/0135-v4-public-safety.md))
  - 화면 문장은 모두 `~요`로 쓰고 낱말을 통일했다. 결과는 내 승패부터 보인다([0136](docs/decisions/0136-v4-plain-wording-and-result.md)). 새 문장을 쓸 때 이 기준을 따른다.
  - 공유 그림·앱 아이콘·대기실·PC 첫 화면을 고른 시안으로 바꿨다([0137](docs/decisions/0137-v4-brand-lobby-and-wide-home.md)). 카카오톡·LINE 의 링크 미리보기는 아직 사람이 확인하지 않았다.
  - 토론 화면 이동과 말풍선, 봇 대사, 첫 판 안내, 하단 단추 이름, 서버 기록, 배포 보호([0138](docs/decisions/0138-v4-table-talk-and-first-game-help.md)). 배포하면 옛 방이 최대 1시간 남으니 주고받는 형식은 이전 버전과 맞춘다.
  - 혼자 연습 진행(봇만 남으면 탈락자 스킵, 토론 뒤쪽 대화, 단서 겹침 없음)과 작은 화면 문제([0144](docs/decisions/0144-v4-solo-pace-and-small-fixes.md)).
  - 한 사람이 몇 판을 하는지 센다. `npm run games -- --remote` 로 본다([0139](docs/decisions/0139-v4-play-count.md)).
  - 모든 화면을 재즈 바 공통 디자인으로 맞췄다([0141](docs/decisions/0141-v4-unified-ui.md), 쓰는 법 [ui-guide](docs/ui-guide.md)). 새 버튼은 `Button`·`Choice`·`Switch` 를 쓴다. `test/unit/uiStaticGuard.test.ts` 가 직접 쓴 `<button>` 과 색을 막는다. 문구 기준은 [0142](docs/decisions/0142-v4-natural-wording.md).
- **v3 공개판**은 그대로다. https://minifia-v3.dhplay.workers.dev (`v3`, `2026-12-02T06:52:08Z+da79b60d`). v2 https://minifia-v2.dhplay.workers.dev (비교용), v1.0 https://minifia.dhplay.workers.dev (`main`·`v1`).
- 그림은 [B안 달빛 누아르](docs/decisions/0093-v3-noir-visual-redesign.md) 재즈 바와 [동물 12종](docs/decisions/0102-animal-characters.md)을 그대로 쓴다. 이미지 재생성은 [에셋 자동 검사](docs/screen-map.md#에셋-자동-검사).
- 다른 PC 는 `git fetch` 후 `git switch v4`.
- 배포는 `npm run deploy` 가 계정·배포 대상 가드를 거친다(가드는 우회하지 않는다). `whoami` 에 Cloudflare 계정이 둘 이상이면 [setup.md](docs/setup.md#공개-운영-결정-0135)대로 `CLOUDFLARE_ACCOUNT_ID` 를 준다. 버전은 `/api/health`.
- `npm run e2e` 기본은 공개판, 로컬은 `-- --url http://localhost:5173 --only 흐름1,흐름2`. 전체 회귀는 나누어 실행하고 간헐 실패는 단독 재검수한다. `politics-badge·whisper·runoff·showdown` 은 꺼 둔 기능이라 돌리지 않는다.
- 커밋 제외: `design/backgrounds/indoor-draft/`, `Claude outputs/`, `.planning/milestone.lock`, `.planning/state.json`.

## 확인 대기 (사용자 답·확인이 필요한 것)

- **실테스트와 공개 전 할 일**은 [TODO.md](TODO.md). 실기기·새 소리·카카오톡 안에서 열기는 아직 사람이 확인하지 않았다.
- 개편에서 정한 것(A~H)은 모두 계획서의 추천안이다. 사용자가 한 줄씩 바꿀 수 있다. 봇 판 마피아 승률은 0130 의 표이고, 사람 판에서 4·6인이 60%를 넘으면 그 인원만 첫날 처형을 빼는 안을 본다.
- **키워드 목록 초안 검토(0089-23)**: `shared/game/keywords.ts` 7장르 306개.
- 레포 재생성은 하지 않는다(사용자 결정). 위생 grep 은 계속.
- **Cloudflare 무료 한도**: DO 하루 쓰기 10만 행을 넘으면 방 만들기가 500(`1101`), 한국 09시 초기화. 대책은 결정 0076. 큰 회귀는 로컬로 돌린다.
- **BM 은 기획·화면 시안까지 확정했고 구현 전이다.** 그림은 [0140](docs/decisions/0140-v4-invite-and-pass-art.md), 화면 시안은 로컬 `~/personal/minifia-play-pass-mockup.html`. 제한과 결제는 실테스트에서 판 수 기록을 본 뒤 켠다. 앱으로 포장할 때는 상대 주소와 같은 출처 검사(`src/net/`, `worker/guard.ts`, `ShareSheet.tsx`)를 먼저 고쳐야 한다. 근거는 로컬 `~/personal/minifia-launch-bm-plan.html`(커밋하지 않음).

## 다음 할 일

1. v4 공개 주소에서 실테스트를 하고 [TODO.md](TODO.md)에 결과를 적는다. `main` 반영은 그 뒤에 정한다.
