# 환경 설정 메모

> 새 PC를 쓰거나 다시 설치할 때만 읽는다(세션 시작 때 읽는 파일이 아니다). 예전 HANDOFF.md 의 "환경 메모"를 옮겼다.

- Mac: `~/personal/` 아래에서 git·gh 가 개인 계정(dhkim1522)으로 자동 전환된다.
- 개인 gh 로그인은 `gh auth login --hostname github.com --git-protocol ssh --insecure-storage` 로 했다. 토큰은 키체인이 아니라 `~/.config/gh-personal/hosts.yml` 에 둔다. 로그인 중 HTTPS 자격 증명 설정(전역 `~/.gitconfig` 변경)은 하지 않는다.
- 집 Windows: 이 저장소를 clone 한 뒤 저장소 안에서 `git config user.email dhkim1522@naver.com` 을 설정한다.
- Node.js 22.12 이상. 처음 받으면 `npm ci`(lock 기준).
- 배경 그림 원본(`design/backgrounds/v5/` 게임 구도, `v3/` 입구)이 바뀌면 `npm run backdrops` 로 `public/backgrounds/*.webp` 7개를 다시 만든다(`scripts/make-backdrops.mjs`, 용량 예산 초과면 실패, 결정적 출력).
- 개발 `npm run dev`(같은 Wi-Fi 폰은 표시되는 LAN 주소로 접속 — HTTP 라 [공유하기] 가 숨고 [링크 복사] 도 실패할 수 있음). 테스트 `npx vitest run`, 타입 검사 `npm run typecheck`(맨 앞에서 `tokens:check` 로 `src/styles/tokens.css` 가 `design/tokens.json` 과 같은지 확인). 배포 `npm run deploy` 후 `node scripts/smoke.mjs --prod --stage full`(옵션 `--players 4~8`, `--previous-version V`; 지금 배포본 버전은 `--print-version`; full 한 판은 밤·아침까지 약 3분). 테스트 방 시나리오 `node scripts/uat-test-room.mjs --prod`. 화면 E2E `npm run e2e`(흐름 여섯 lobby·police5·citizen4·mafia8·doctor5·spec4, Chrome 경로는 `CHROME_PATH`, 결정 0025).
- `worker-configuration.d.ts` 는 typecheck 가 만든다(커밋 안 함). `compatibility_date` 는 `2026-10-12` 로 고정(오늘 날짜로 두면 `vite dev` 가 실패). 토큰은 `design/tokens.json` 을 고치고 `npm run tokens`.
- Cloudflare: 개인 계정(이메일 인증 완료), workers.dev 하위 도메인 `dhplay`(계정 전체 공용, 바꾸면 모든 Worker 주소가 바뀜). **Worker 이름을 바꾸면 주소가 바뀐다.** v4 브랜치는 `minifia-v4`, v3 브랜치는 `minifia-v3`, v2 브랜치는 `minifia-v2`(비교용으로 남김), v1 브랜치는 `minifia` 로만 배포하고, 이름은 `scripts/deploy-target.mjs` 한 곳이 정한다(v1.0 은 v1 브랜치에서만 배포). `npm run deploy` 가 배포 전에 `scripts/check-account.mjs` 로 개인 계정(`wrangler whoami`)인지, 빌드 뒤 `scripts/check-deploy-target.mjs` 로 배포 대상이 `WORKER_NAME`(v4 브랜치는 `minifia-v4`) 인지 확인하고, 아니면 멈춘다(결정 0042·0043). 버전 미리보기 주소는 꺼져 있다(`preview_urls: false`).
- **집 Windows PC 에서 배포하려면 그 PC 에서 `npx wrangler login` 을 개인 Cloudflare 계정으로 한 번 해야 한다**.
- GSD·gsd-addons 설치 (PC 마다 한 번):
  - Mac: `CLAUDE_CONFIG_DIR=~/.claude-personal npx @opengsd/gsd-core@latest --claude --global` (설정 폴더를 꼭 명시한다)
  - gsd-addons: `~/personal/gsd-addons` 에 clone 한 뒤 `claude plugin marketplace add ~/personal/gsd-addons`, `claude plugin install gsd-addons@gsd-addons --scope user`. 고친 뒤에는 `claude plugin marketplace update gsd-addons`.
  - Windows: 같은 명령을 그 PC 의 개인 Claude 설정 폴더 기준으로 실행한다.

## 공개 운영 (결정 0135)

- **v4 배포**: 기록 DB `minifia-v4-games` 는 만들어 두었다(2026-12-25). 새 이전 파일이 생기면 `npx wrangler d1 migrations apply minifia-v4-games --remote` 를 돌린 뒤 `npm run deploy` 한다. `whoami` 에 Cloudflare 계정이 둘 이상 보이면 v3·v4 가 있는 개인 계정의 ID 를 `CLOUDFLARE_ACCOUNT_ID` 환경 변수로 주고 실행한다(ID 는 저장소에 적지 않는다).
- **점검 중 안내**: `wrangler.jsonc` 의 `MAINTENANCE` 를 `"1"` 로 바꿔 배포하면 새 방만 막힌다. 진행 중인 방은 끝까지 하고, 끝나면 `""` 로 되돌려 배포한다.
- **사람 확인(Turnstile)**: Cloudflare 대시보드에서 위젯을 만들고 사이트 키를 `TURNSTILE_SITE_KEY` 에 적은 뒤 `npx wrangler secret put TURNSTILE_SECRET` 으로 비밀 키를 넣는다. 둘 다 있을 때만 켜진다. 로컬 시험 키는 사이트 `1x00000000000000000000AA`, 비밀 `1x0000000000000000000000000000000AA`(항상 통과)이고 비밀 키는 `.dev.vars` 에만 둔다.
- **신고 보기**: `npx wrangler d1 execute minifia-v4-games --remote --command "SELECT * FROM reports ORDER BY created_at DESC LIMIT 20"`. 30일이 지난 신고는 매일 자동으로 지운다. 받은 신고는 이틀 안에 보고, 지울 요청이 오면 `DELETE FROM reports WHERE id = '…'` 로 지운다.
- **사용량 알림**: 대시보드 Notifications 에서 Workers·Durable Objects·D1 사용량 알림을 켠다. 무료 한도를 넘으면 그날 게임이 멈추므로 공개 모집 전에 유료로 바꾼다.

## Codex 역할 설정

저장소를 열고 새 채팅에서 작업을 요청하면 된다. [AGENTS.md](../AGENTS.md)의 배정 절차와 `.codex/agents/`의 `designer.toml`, `developer.toml`, `tester.toml`을 저장소에서 함께 받는다. Codex 작업은 이 세 역할을 통해 직접 진행한다.

예전에 Codex용 GSD를 설치한 체크아웃은 `.codex/gsd-install-state.json`으로 확인할 수 있다. 설치 당시 추가된 `gsd-core`, `skills/gsd-*`, `agents/gsd-*`와 GSD가 생성한 훅 및 설정을 프로젝트 밖에 보관하면 불필요한 GSD 항목이 새 채팅에 표시되지 않는다. 위 세 역할 파일은 저장소 설정이다.

Claude Code는 위의 Claude용 GSD 설치 절차와 `CLAUDE.md`를 사용한다. 두 환경 모두 `HANDOFF.md`, `.planning/`, `docs/`, `design/`의 기록을 참고한다.

## 스킬과 MCP 선택 설치

개인 [`ai-skills`](https://github.com/dhkim1522/ai-skills)에서 현재 작업에 필요한 항목을 고른다. 이미 설치된 스킬은 원래 이름으로 호출한다.

| 작업 | Codex | Claude Code |
| --- | --- | --- |
| 규칙 검토와 4인·8인 플레이테스트 설계 | `$game-designer` | `/game-designer` |
| 브라우저에서 조작 재현, 캡처, 트레이스 | `$playwright-cli` | `/playwright-cli` |

스킬이 없는 PC에서는 개인 GitHub 계정으로 `ai-skills`를 받은 뒤, 필요한 스킬 폴더만 사용 중인 도구의 스킬 경로에 원래 폴더명으로 연결한다. `game-designer`는 `skills/games/game-designer`, `playwright-cli`는 `skills/development/playwright-cli`에 있다. 대상 경로는 Codex의 `~/.agents/skills/`와 Claude Code의 `~/.claude/skills/`다. `CLAUDE_CONFIG_DIR`이 설정돼 있으면 Claude Code는 그 아래의 `skills/`를 쓴다. Windows에서는 Junction, Mac에서는 심볼릭 링크를 쓰고, 새 세션에서 해당 이름을 확인한다.

Playwright CLI도 필요한 경우 [`ai-skills`의 README](https://github.com/dhkim1522/ai-skills#필요할-때-호출하기)에 적힌 버전으로 설치한다. 프로젝트의 회귀 검사는 위의 `npm run e2e`를 사용한다.

MCP는 작업에 필요한 경우에만 사용하는 클라이언트에 등록한다. Worker 운영 로그를 조사할 때는 [Cloudflare API MCP 가이드](https://github.com/dhkim1522/ai-skills/blob/main/mcp/cloudflare/README.md), 투명 PNG의 크기와 여백을 가공할 때는 [PhotoCraft MCP 가이드](https://github.com/dhkim1522/ai-skills/blob/main/mcp/photocraft/README.md)를 참고한다. 연결 설정과 인증 정보는 사용하는 PC에서 관리한다.
