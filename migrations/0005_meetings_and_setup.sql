-- NULL means the starter list. An empty list turns setup tasks off.
ALTER TABLE accounts ADD COLUMN setup_steps TEXT, ADD COLUMN setup_version INTEGER NOT NULL DEFAULT 1;

CREATE TABLE meetings (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  client_id TEXT,
  lead_id TEXT,
  title TEXT NOT NULL CHECK (title <> ''),
  meeting_date TEXT NOT NULL CHECK (meeting_date <> ''),
  attendees TEXT NOT NULL DEFAULT '',
  staff_notes TEXT NOT NULL DEFAULT '',
  promises TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_by TEXT,
  CHECK ((client_id IS NULL AND lead_id IS NOT NULL) OR (lead_id IS NULL AND client_id IS NOT NULL)),
  FOREIGN KEY (client_id, account_id) REFERENCES clients (id, account_id) ON DELETE CASCADE,
  FOREIGN KEY (lead_id, account_id) REFERENCES leads (id, account_id) ON DELETE CASCADE
);
ALTER TABLE meetings ENABLE ROW LEVEL SECURITY;

-- Keep the original promise even when someone renames the task. Erasing a meeting clears both fields.
ALTER TABLE to_dos ADD COLUMN setup_position INTEGER, ADD COLUMN meeting_id TEXT, ADD COLUMN promise TEXT;
