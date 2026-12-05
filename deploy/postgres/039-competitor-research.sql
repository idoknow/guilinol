BEGIN;

-- 友商调研：每分钟采样与小时汇总（IDOK-988，默认监测南宁 Online /v1/population）
CREATE TABLE IF NOT EXISTS competitor_population_minute (
  competitor text NOT NULL,
  ts timestamptz NOT NULL,
  online integer NOT NULL,
  solo integer NOT NULL DEFAULT 0,
  total integer NOT NULL,
  max_players integer,
  latency_ms integer,
  PRIMARY KEY (competitor, ts)
);

CREATE INDEX IF NOT EXISTS competitor_population_minute_ts
  ON competitor_population_minute (competitor, ts DESC);

CREATE TABLE IF NOT EXISTS competitor_population_hour (
  competitor text NOT NULL,
  ts timestamptz NOT NULL,
  online real NOT NULL,
  solo real NOT NULL DEFAULT 0,
  total real NOT NULL,
  peak_total integer NOT NULL,
  peak_online integer NOT NULL,
  peak_solo integer NOT NULL DEFAULT 0,
  peak_at timestamptz NOT NULL,
  samples integer NOT NULL DEFAULT 1,
  PRIMARY KEY (competitor, ts)
);

CREATE INDEX IF NOT EXISTS competitor_population_hour_ts
  ON competitor_population_hour (competitor, ts DESC);

COMMIT;
