-- The task list: anything that needs doing, by a person or an agent. It starts out empty.
-- Not the same as "tasks", which is what a client's plan owes each month. Staff only: never show to a client.
-- So a task can only point at a lead in the same account.
CREATE UNIQUE INDEX leads_one_in_account ON leads (id, account_id);

CREATE TABLE to_dos (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  name TEXT NOT NULL CHECK (name <> ''),
  status TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'To do', 'Agent on it', 'Needs a person', 'On hold', 'Done')),
  priority TEXT NOT NULL DEFAULT 'Normal' CHECK (priority IN ('High', 'Normal', 'Low')),
  due_date TEXT NOT NULL DEFAULT '',
  client_id TEXT, -- a client, a lead, or neither
  lead_id TEXT,
  person_id TEXT NOT NULL DEFAULT '', -- whose it is. Empty means nobody. The app checks they are on this team
  agent TEXT NOT NULL DEFAULT '', -- the agent working on it now
  question TEXT NOT NULL DEFAULT '', -- what an agent needs from the person
  staff_notes TEXT NOT NULL DEFAULT '',
  done_on TEXT NOT NULL DEFAULT '',
  done_by TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_by TEXT,
  FOREIGN KEY (client_id, account_id) REFERENCES clients (id, account_id) ON DELETE CASCADE,
  FOREIGN KEY (lead_id, account_id) REFERENCES leads (id, account_id) ON DELETE CASCADE
);
CREATE INDEX to_dos_by_account ON to_dos (account_id);
CREATE INDEX to_dos_by_client ON to_dos (client_id);
CREATE INDEX to_dos_by_lead ON to_dos (lead_id);
ALTER TABLE to_dos ENABLE ROW LEVEL SECURITY;
