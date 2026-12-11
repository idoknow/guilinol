-- 富甲天下桌游房间：等人上桌的房间（公开 / 密码），开局后各端按同一条有序事件记录锁步推进。见 docs/fujia-board.md「房间联机」。
BEGIN;
CREATE TABLE IF NOT EXISTS fujia_rooms (
  id text PRIMARY KEY CHECK (id ~ '^[0-9]{6}$'),
  host text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- sha256(房号:密码) 十六进制；null 是公开房
  pin text,
  stage text NOT NULL DEFAULT 'waiting' CHECK (stage IN ('waiting','playing','over')),
  seed bigint,
  -- 4 个座位：null 空着（开局时 AI 补上），或 {user,uid,name,look,role,ready,seen,gone}
  seats jsonb NOT NULL,
  -- 每个账号输错密码的次数
  misses jsonb NOT NULL DEFAULT '{}',
  -- 最后一条事件的序号，-1 是还没开局
  n integer NOT NULL DEFAULT -1,
  -- 房间每变一次（座位、阶段、事件）加一，长轮询拿它判断要不要回来
  v integer NOT NULL DEFAULT 0,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS fujia_rooms_waiting ON fujia_rooms (updated_at) WHERE stage = 'waiting';
CREATE TABLE IF NOT EXISTS fujia_events (
  room_id text NOT NULL REFERENCES fujia_rooms(id) ON DELETE CASCADE,
  n integer NOT NULL,
  seat smallint NOT NULL CHECK (seat BETWEEN 0 AND 3),
  kind text NOT NULL,
  body jsonb,
  at bigint NOT NULL,
  PRIMARY KEY (room_id, n)
);
COMMIT;
