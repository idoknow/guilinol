-- 041-sessions-expiry.sql（IDOK-1150）过期会话索引与一次性清理。可重复执行。
-- 之后由 API 进程每小时分批删除过期会话（server/index.mjs），这里只补索引并清掉历史积压。
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
DELETE FROM sessions WHERE expires <= unixepoch();
