-- created_at is the first start report. A corrected finish keeps the original times.
CREATE TABLE executions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  run_id TEXT NOT NULL,
  automation TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  team TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT 'Running' CHECK (result IN ('Running', 'Done', 'Needs a person', 'Failed')),
  staff_notes TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  finished_at TEXT,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (account_id, run_id)
);
ALTER TABLE executions ENABLE ROW LEVEL SECURITY;
