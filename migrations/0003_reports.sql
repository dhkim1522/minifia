-- 신고(결정 0135). 신고한 사람이 볼 수 있던 최근 공개·비공개 채팅 몇 줄만 함께 남긴다. 접속 주소는 저장하지 않는다.
-- 30일이 지나면 매일 도는 정리(worker/index.ts scheduled)가 지운다. 적용된 뒤에는 새 마이그레이션 파일로만 바꾼다.
CREATE TABLE reports (
  id TEXT PRIMARY KEY,                             -- 신고한 사람과 대상의 조합 — 같은 대상은 한 번만 남는다
  created_at INTEGER NOT NULL,                     -- epoch ms
  reason TEXT NOT NULL CHECK (reason IN ('abuse', 'sexual', 'name', 'disrupt')),
  room TEXT NOT NULL,
  phase TEXT NOT NULL,
  target_name TEXT NOT NULL,
  reporter_name TEXT NOT NULL,
  lines TEXT NOT NULL                              -- JSON [{name, ch, text, at}]
);
CREATE INDEX reports_created_at ON reports (created_at);
