-- The first version of the database.
-- Never edit this file after it has run online. Add 0002_something.sql instead.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Staff only, the whole table. One row per person who may use the app. Turning someone off keeps their history.
CREATE TABLE team (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL,
  business TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  service TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Paused', 'Past')),
  start_date TEXT NOT NULL DEFAULT '',
  renewal_date TEXT NOT NULL DEFAULT '',
  staff_notes TEXT NOT NULL DEFAULT '', -- staff only: never show to a client
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_by TEXT,
  UNIQUE (id, account_id)
);
-- Two clients can't share an email, even if two people add them at the same moment.
CREATE UNIQUE INDEX clients_one_email ON clients (account_id, email) WHERE email <> '' AND deleted_at IS NULL;
CREATE INDEX clients_by_account ON clients (account_id, deleted_at);

-- Staff only, the whole table.
CREATE TABLE leads (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  client_id TEXT,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT 'New' CHECK (stage IN ('New', 'Talking', 'Proposal', 'Won', 'Lost')),
  position REAL NOT NULL DEFAULT 0,
  value REAL NOT NULL DEFAULT 0,
  next_step TEXT NOT NULL DEFAULT '',
  next_step_date TEXT NOT NULL DEFAULT '',
  staff_notes TEXT NOT NULL DEFAULT '', -- staff only: never show to a client
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_by TEXT,
  -- A lead can only point at a client in the same account.
  FOREIGN KEY (client_id, account_id) REFERENCES clients (id, account_id)
);
CREATE INDEX leads_by_account ON leads (account_id, deleted_at, stage, position);
CREATE INDEX leads_by_client ON leads (client_id);

-- Staff only, the whole table: old and new values include staff notes, even on rows with a client_id.
-- Who changed what. The app only adds rows. Erasing a person blanks their details here too.
CREATE TABLE activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  client_id TEXT,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  record_name TEXT NOT NULL DEFAULT '',
  before TEXT,
  after TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX activity_by_account ON activity (account_id, id);
CREATE INDEX activity_by_record ON activity (account_id, record_type, record_id, id);
