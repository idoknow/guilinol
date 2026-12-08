-- 入账核对拒绝的细节（客户端报的值 vs 服务端裁定的值），后台「时间与天气」页和安全中心查看用。
-- 没跑这条迁移时服务端照常拒绝入账，只是不记细节。
ALTER TABLE player_ledger_rejects ADD COLUMN IF NOT EXISTS detail JSONB;
CREATE INDEX IF NOT EXISTS idx_player_ledger_rejects_code ON player_ledger_rejects(code, server_at DESC);
