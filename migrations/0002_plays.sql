-- 시작한 판 기록(결정 0130, 1-6). games 는 끝난 판만 남기므로 완주율·한 판 더 비율을 볼 수 없다 — 시작할 때 한 줄을 만들고 끝날 때 채운다.
-- 닉네임·채팅·접속 정보는 저장하지 않는다. 열은 이 10개뿐이다. 적용된 뒤에는 새 마이그레이션 파일로만 바꾼다.
CREATE TABLE plays (
  id TEXT PRIMARY KEY,                             -- games.id 와 같은 판 id
  started_at INTEGER NOT NULL,                     -- epoch ms
  round INTEGER NOT NULL DEFAULT 1,                -- 같은 방의 몇 번째 판인가. 2 이상이면 한 판 더 한 것이다
  players INTEGER NOT NULL,
  bots INTEGER NOT NULL DEFAULT 0,
  has_bots INTEGER NOT NULL DEFAULT 0,             -- 봇이 있거나 테스트 방
  status TEXT NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'ended', 'abandoned')),
  finished_at INTEGER,
  left_count INTEGER NOT NULL DEFAULT 0,           -- 게임 중 나갔거나 2분 넘게 끊겨 빠진 사람
  fault_count INTEGER NOT NULL DEFAULT 0           -- 화면 오류로 '다시 들어가기' 화면이 뜬 횟수
);
CREATE INDEX plays_started_at ON plays (started_at);
