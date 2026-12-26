-- 한 사람이 몇 판을 했는지(결정 0139). 로그인이 없어 기기가 만든 무작위 번호로 구별하고, 그 번호도 해시로 바꿔 넣는다.
-- 닉네임·방 번호·판 id·접속 정보는 저장하지 않는다. 1년 넘게 하지 않은 줄은 매일 도는 정리가 지운다. 적용된 뒤에는 새 마이그레이션 파일로만 바꾼다.
CREATE TABLE players (
  id TEXT PRIMARY KEY,                             -- 기기 번호의 SHA-256(hex)
  first_at INTEGER NOT NULL,                       -- 처음 센 판이 끝난 시각, epoch ms
  last_at INTEGER NOT NULL,                        -- 마지막으로 센 판이 끝난 시각
  games INTEGER NOT NULL DEFAULT 1,                -- 봇·테스트 방 판은 세지 않는다
  days INTEGER NOT NULL DEFAULT 1                  -- 판을 한 날 수. 하루는 한국 시각 오전 6시에 바뀐다
);
CREATE INDEX players_last_at ON players (last_at);
